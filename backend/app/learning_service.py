from __future__ import annotations

from datetime import UTC, datetime, timedelta
from threading import RLock
from uuid import uuid4

from .chaoxing_adapter import ChaoxingAdapter, ChaoxingAdapterError
from .knowledge_domain import CourseCreate
from .knowledge_store import KnowledgeStore
from .learning_domain import (
    FinishLogin,
    FolderMapping,
    ImportJob,
    ImportJobItem,
    ImportPreview,
    JobDetail,
    LearningConnection,
    LearningStatus,
    PreviewFile,
    QrLoginTicket,
)
from .learning_store import LearningStore

PREVIEW_TTL = timedelta(minutes=30)
CONNECTION_TTL = timedelta(hours=24)


class LearningService:
    def __init__(
        self,
        learning_store: LearningStore,
        adapter: ChaoxingAdapter | object,
        knowledge_store: KnowledgeStore,
    ):
        self.learning_store = learning_store
        self.adapter = adapter
        self.knowledge_store = knowledge_store
        self._login_lock = RLock()
        self._login_owners: dict[str, tuple[str, str, str]] = {}
        self._login_starting: set[tuple[str, str]] = set()

    def status(self, workspace_id: str, user_id: str) -> LearningStatus:
        loaded = self.learning_store.load_connection(workspace_id, user_id)
        connection = None
        if loaded is not None:
            connection = LearningConnection.model_validate(
                loaded.model_dump(
                    exclude={"cookies", "account_fingerprint"},
                )
            )
        return LearningStatus(
            enabled=bool(getattr(self.adapter, "enabled", True)),
            connection=connection,
        )

    def begin_login(self, workspace_id: str, user_id: str) -> QrLoginTicket:
        self._sweep_login_owners()
        owner_key = (workspace_id, user_id)
        with self._login_lock:
            if owner_key in self._login_starting:
                raise ValueError("login_in_progress")
            self._login_starting.add(owner_key)
            previous_ids = []
            for login_id, owner in list(self._login_owners.items()):
                if owner[:2] == owner_key:
                    previous_ids.append(login_id)
                    self._login_owners.pop(login_id, None)
        try:
            for login_id in previous_ids:
                self.adapter.cancel_login(login_id)
            ticket = self.adapter.start_login()
        except Exception:
            with self._login_lock:
                self._login_starting.discard(owner_key)
            raise
        with self._login_lock:
            self._login_owners[ticket.id] = (
                workspace_id,
                user_id,
                ticket.expires_at,
            )
            self._login_starting.discard(owner_key)
        return ticket

    def qr_image(
        self,
        login_id: str,
        workspace_id: str,
        user_id: str,
    ) -> bytes:
        self._authorize_login(login_id, workspace_id, user_id)
        return self.adapter.qr_image(login_id)

    def refresh_login(
        self,
        login_id: str,
        workspace_id: str,
        user_id: str,
    ) -> QrLoginTicket:
        self._authorize_login(login_id, workspace_id, user_id)
        ticket = self.adapter.refresh_login(login_id)
        with self._login_lock:
            owner = self._login_owners.get(login_id)
            if owner is None or owner[:2] != (workspace_id, user_id):
                raise ValueError("login_not_found")
            self._login_owners[login_id] = (
                workspace_id,
                user_id,
                max((owner[2], ticket.expires_at), key=datetime.fromisoformat),
            )
        return ticket

    def finish_login(
        self,
        login_id: str,
        workspace_id: str,
        user_id: str,
    ) -> FinishLogin:
        self._authorize_login(login_id, workspace_id, user_id)
        result = self.adapter.login_status(login_id)
        if result.status != "connected":
            if result.status in {"cancelled", "expired", "verification_required"}:
                self.adapter.cancel_login(login_id)
                self._forget_login(login_id)
            return result
        cookies = self.adapter.take_cookies(login_id)
        with self._login_lock:
            owner = self._login_owners.get(login_id)
            if owner is None or owner[:2] != (workspace_id, user_id):
                raise ValueError("login_not_found")
            self.learning_store.save_connection(
                workspace_id=workspace_id,
                user_id=user_id,
                remote_nickname=result.remote_nickname,
                cookies=cookies,
                expires_at=(datetime.now(UTC) + CONNECTION_TTL).isoformat(),
            )
            self._login_owners.pop(login_id)
        return result

    def cancel_login(
        self,
        login_id: str,
        workspace_id: str,
        user_id: str,
    ) -> None:
        self._authorize_login(login_id, workspace_id, user_id)
        self._forget_login(login_id)
        self.adapter.cancel_login(login_id)

    def sweep_expired_logins(self) -> int:
        removed = 0
        sweep = getattr(self.adapter, "sweep_expired", None)
        if sweep:
            removed = sweep()
        self._sweep_login_owners()
        return removed

    def _expire_upstream_session(
        self,
        workspace_id: str,
        user_id: str,
        connection_generation: str | None,
        error: ChaoxingAdapterError,
    ) -> None:
        if error.code == "session_expired":
            self.learning_store.expire_connection(
                workspace_id,
                user_id,
                connection_generation,
            )

    def create_preview(
        self,
        workspace_id: str,
        user_id: str,
    ) -> ImportPreview:
        connection = self.learning_store.load_connection(workspace_id, user_id)
        if (
            connection is None
            or connection.status != "connected"
            or not connection.cookies
        ):
            raise ValueError("session_expired")
        try:
            courses = self.adapter.catalog(connection.cookies)
        except ChaoxingAdapterError as exc:
            self._expire_upstream_session(
                workspace_id,
                user_id,
                connection.connection_generation,
                exc,
            )
            raise
        except Exception as exc:
            raise ChaoxingAdapterError("upstream_unavailable") from exc
        # Re-opening the dialog rebuilds the preview. Carry over documents that
        # were already fetched, otherwise every visit resets them to empty and
        # the user has to read each course again.
        cached = self.learning_store.latest_course_contents(
            workspace_id,
            user_id,
            connection_generation=connection.connection_generation,
        )
        merged = []
        for course in courses:
            contents = cached.get(course.id)
            if contents is not None:
                if not course.contents_loaded:
                    documents = contents.documents
                    videos = contents.video_links
                    read_at = contents.contents_read_at
                else:
                    chapter_files = [file for file in contents.documents if file.id in contents.chapter_file_ids]
                    documents = list({file.id: file for file in [*chapter_files, *course.documents]}.values())
                    videos = list(dict.fromkeys([*course.video_links, *contents.chapter_video_links]))
                    read_at = course.contents_read_at or datetime.now(UTC).isoformat()
                course = course.model_copy(update={
                    "documents": documents, "video_links": videos, "contents_read_at": read_at,
                    "chapters_read": contents.chapters_read, "chapters_total": contents.chapters_total,
                    "chapters_next_offset": contents.chapters_next_offset,
                    "chapter_file_ids": contents.chapter_file_ids,
                    "chapter_video_links": contents.chapter_video_links,
                    "chapters_read_at": contents.chapters_read_at,
                })
            merged.append(course)
        preview = self.learning_store.create_preview(
            workspace_id=workspace_id,
            user_id=user_id,
            courses=merged,
            expires_at=(datetime.now(UTC) + PREVIEW_TTL).isoformat(),
            connection_generation=connection.connection_generation,
        )
        self.learning_store.touch_connection(workspace_id, user_id)
        return preview

    def load_course_documents(
        self,
        workspace_id: str,
        user_id: str,
        preview_id: str,
        course_id: str,
    ) -> ImportPreview:
        """Fetch one preview course's Materials and store a complete result."""
        connection = self.learning_store.load_connection(workspace_id, user_id)
        if (
            connection is None
            or connection.status != "connected"
            or not connection.cookies
        ):
            raise ValueError("session_expired")
        preview = self.learning_store.get_preview(workspace_id, user_id, preview_id)
        if preview is None:
            raise ValueError("preview_not_found")
        if (
            preview.connection_generation is not None
            and preview.connection_generation != connection.connection_generation
        ):
            raise ValueError("preview_not_found")
        course = next(
            (item for item in preview.courses if item.id == course_id), None
        )
        if course is None:
            raise ValueError("preview_course_not_found")
        external = course.id.split(":", 1)
        external_course_id = external[0]
        class_id = external[1] if len(external) > 1 else ""
        reader = getattr(self.adapter, "course_materials", None) or self.adapter.course_documents
        try:
            fetched = reader(
                connection.cookies,
                course_id=external_course_id,
                class_id=class_id,
                cpi=course.cpi,
                title=course.title,
                teacher=course.teacher,
            )
        except ChaoxingAdapterError as exc:
            self._expire_upstream_session(
                workspace_id,
                user_id,
                connection.connection_generation,
                exc,
            )
            raise
        self.learning_store.replace_preview_course_contents(
            preview_id=preview_id,
            course_id=course_id,
            workspace_id=workspace_id,
            user_id=user_id,
            documents=fetched.documents,
            video_links=fetched.video_links,
            connection_generation=connection.connection_generation,
        )
        self.learning_store.touch_connection(workspace_id, user_id)
        updated = self.learning_store.get_preview(workspace_id, user_id, preview_id)
        if updated is None:
            raise ValueError("preview_not_found")
        return updated

    def load_course_chapters(
        self,
        workspace_id: str,
        user_id: str,
        preview_id: str,
        course_id: str,
    ) -> ImportPreview:
        """Read at most five chapters, resuming only from persisted progress."""
        connection = self.learning_store.load_connection(workspace_id, user_id)
        if connection is None or connection.status != "connected" or not connection.cookies:
            raise ValueError("session_expired")
        preview = self.learning_store.get_preview(workspace_id, user_id, preview_id)
        if preview is None or (
            preview.connection_generation is not None
            and preview.connection_generation != connection.connection_generation
        ):
            raise ValueError("preview_not_found")
        course = next((course for course in preview.courses if course.id == course_id), None)
        if course is None or preview.archive_relpath:
            raise ValueError("preview_course_not_found")
        if course.chapters_total is not None and course.chapters_next_offset is None:
            return preview
        offset = course.chapters_next_offset or 0
        external = course.id.split(":", 1)
        try:
            batch = self.adapter.chapter_materials(
                connection.cookies,
                course_id=external[0], class_id=external[1] if len(external) > 1 else "",
                cpi=course.cpi, title=course.title, teacher=course.teacher,
                offset=offset, max_chapters=5,
            )
        except ChaoxingAdapterError as exc:
            self._expire_upstream_session(
                workspace_id,
                user_id,
                connection.connection_generation,
                exc,
            )
            raise
        except Exception as exc:
            raise ChaoxingAdapterError("upstream_unavailable") from exc
        read, total, next_offset = batch.chapters_read, batch.chapters_total, batch.next_offset
        if (
            type(read) is not int or type(total) is not int
            or read < offset or total < read or read > offset + 5
            or (next_offset is None and read != total)
            or (next_offset is not None and (
                type(next_offset) is not int or next_offset != read
                or next_offset <= offset or next_offset >= total
            ))
        ):
            raise ChaoxingAdapterError("upstream_changed")
        self.learning_store.merge_preview_course_chapters(
            preview_id=preview_id, course_id=course_id,
            workspace_id=workspace_id, user_id=user_id,
            documents=[file.model_copy(update={"source": "chapter"}) for file in batch.documents],
            video_links=batch.video_links, expected_offset=offset,
            chapters_read=read, chapters_total=total, next_offset=next_offset,
            connection_generation=connection.connection_generation,
        )
        self.learning_store.touch_connection(workspace_id, user_id)
        updated = self.learning_store.get_preview(workspace_id, user_id, preview_id)
        if updated is None:
            raise ValueError("preview_not_found")
        return updated

    def create_zip_preview(
        self,
        workspace_id: str,
        user_id: str,
        archive_relpath: str,
        courses,
        preview_id: str | None = None,
    ) -> ImportPreview:
        return self.learning_store.create_preview(
            workspace_id=workspace_id,
            user_id=user_id,
            courses=courses,
            expires_at=(datetime.now(UTC) + PREVIEW_TTL).isoformat(),
            archive_relpath=archive_relpath,
            preview_id=preview_id,
        )

    def create_import(
        self,
        workspace_id: str,
        user_id: str,
        preview_id: str,
        mappings: list[FolderMapping],
    ) -> ImportJob:
        preview = self.learning_store.get_preview(
            workspace_id,
            user_id,
            preview_id,
        )
        if preview is None:
            raise ValueError("preview_not_found")
        if not mappings:
            raise ValueError("nothing_selected")
        if not preview.archive_relpath:
            self.require_preview_cookies(workspace_id, user_id, preview)
        courses = {course.id: course for course in preview.courses}
        mapping_by_course: dict[str, FolderMapping] = {}
        for mapping in mappings:
            if mapping.preview_course_id not in courses:
                raise ValueError("preview_course_not_found")
            if mapping.preview_course_id in mapping_by_course:
                raise ValueError("duplicate_mapping")
            mapping_by_course[mapping.preview_course_id] = mapping

        selected_documents: dict[str, list[PreviewFile]] = {}
        selected_videos: set[str] = set()
        for course_id, mapping in mapping_by_course.items():
            course = courses[course_id]
            supported = {file.id: file for file in course.documents if file.supported}
            requested = (
                set(mapping.selected_document_ids)
                if mapping.selected_document_ids is not None
                else None
            )
            if requested is not None and not requested.issubset(supported):
                raise ValueError("invalid_document_selection")
            if mapping.mode == "skip":
                continue
            selected_documents[course_id] = [
                file for file_id, file in supported.items()
                if requested is None or file_id in requested
            ]
            if course.video_links and mapping.include_video_links:
                selected_videos.add(course_id)
        selected_courses = {
            course_id for course_id, files in selected_documents.items() if files
        } | selected_videos
        if not selected_courses:
            raise ValueError("nothing_to_import")

        merge_targets: dict[str, str] = {}
        for course_id, mapping in mapping_by_course.items():
            if mapping.mode != "merge" or course_id not in selected_courses:
                continue
            if not mapping.target_course_id:
                raise ValueError("target_course_required")
            target = self.knowledge_store.get_course(
                mapping.target_course_id,
                workspace_id,
            )
            if target is None:
                raise ValueError("course_not_found")
            merge_targets[course_id] = target.id

        target_by_course: dict[str, str] = dict(merge_targets)
        created_course_ids: list[str] = []
        try:
            for course_id, mapping in mapping_by_course.items():
                if mapping.mode != "new" or course_id not in selected_courses:
                    continue
                course = courses[course_id]
                created = self.knowledge_store.create_course(
                    CourseCreate(
                        title=(mapping.folder_title or course.title).strip()[:80],
                        description="从学习通导入的课程资料，视频仅保留链接。",
                        color="#e25d3f",
                    ),
                    workspace_id,
                )
                created_course_ids.append(created.id)
                target_by_course[course_id] = created.id

            items: list[ImportJobItem] = []
            for course_id, target_course_id in target_by_course.items():
                course = courses[course_id]
                for file in selected_documents[course_id]:
                    items.append(
                        ImportJobItem(
                            id=uuid4().hex,
                            job_id="",
                            kind="zip_file" if file.archive_member else "file",
                            title=file.name,
                            external_course_id=course.id,
                            external_file_id=file.id,
                            target_course_id=target_course_id,
                            source_url=file.remote_url,
                            archive_member=file.archive_member,
                            size_bytes=file.size_bytes,
                        )
                    )
                if course_id in selected_videos:
                    items.append(
                        ImportJobItem(
                            id=uuid4().hex,
                            job_id="",
                            kind="video_links",
                            title=f"{course.title} · 视频资料链接",
                            external_course_id=course.id,
                            external_file_id=None,
                            target_course_id=target_course_id,
                            size_bytes=0,
                        )
                    )
            if not items:
                raise ValueError("nothing_to_import")
            return self.learning_store.create_job(
                workspace_id=workspace_id,
                user_id=user_id,
                preview_id=preview.id,
                total_items=len(items),
                items=items,
            )
        except Exception:
            for course_id in created_course_ids:
                try:
                    self.knowledge_store.delete_course(course_id, workspace_id)
                except KeyError:
                    pass
            raise

    def require_preview_cookies(
        self, workspace_id: str, user_id: str, preview: ImportPreview
    ) -> dict[str, str]:
        connection = self.learning_store.load_connection(workspace_id, user_id)
        if (
            connection is None
            or connection.status != "connected"
            or not connection.cookies
            or not preview.connection_generation
            or preview.connection_generation != connection.connection_generation
        ):
            raise ValueError("session_expired")
        return connection.cookies

    def is_zip_preview(
        self,
        workspace_id: str,
        user_id: str,
        preview_id: str,
    ) -> bool:
        return bool(
            self.learning_store.get_preview_archive_relpath(
                workspace_id,
                user_id,
                preview_id,
            )
        )

    def is_zip_job(
        self,
        workspace_id: str,
        user_id: str,
        job_id: str,
    ) -> bool:
        job = self.learning_store.get_job(workspace_id, user_id, job_id)
        return bool(
            job
            and self.learning_store.get_preview_archive_relpath(
                workspace_id,
                user_id,
                job.preview_id,
            )
        )

    def get_job_detail(
        self,
        workspace_id: str,
        user_id: str,
        job_id: str,
    ) -> JobDetail | None:
        job = self.learning_store.get_job(workspace_id, user_id, job_id)
        if job is None:
            return None
        return JobDetail(
            job=job,
            items=self.learning_store.list_job_items(
                workspace_id,
                user_id,
                job_id,
            ),
        )

    def cancel_job(
        self,
        workspace_id: str,
        user_id: str,
        job_id: str,
    ) -> ImportJob | None:
        job = self.learning_store.get_job(workspace_id, user_id, job_id)
        if job is None:
            return None
        if job.status not in {"queued", "reading", "downloading", "parsing"}:
            raise ValueError("invalid_job_state")
        return self.learning_store.update_job(
            workspace_id=workspace_id,
            user_id=user_id,
            job_id=job_id,
            status="cancelled",
            cancel_requested=True,
            finished_at=datetime.now(UTC).isoformat(),
        )

    def retry_failed(
        self,
        workspace_id: str,
        user_id: str,
        job_id: str,
    ) -> ImportJob | None:
        job = self.learning_store.get_job(workspace_id, user_id, job_id)
        if job is None:
            return None
        if job.status not in {"partial_failed", "session_expired"}:
            raise ValueError("invalid_job_state")
        if not self.is_zip_preview(workspace_id, user_id, job.preview_id):
            preview = self.learning_store.get_preview(workspace_id, user_id, job.preview_id)
            if preview is None:
                raise ValueError("preview_not_found")
            self.require_preview_cookies(workspace_id, user_id, preview)
        for item in self.learning_store.list_job_items(
            workspace_id,
            user_id,
            job_id,
        ):
            if item.status != "failed":
                continue
            self.learning_store.update_job_item(
                workspace_id=workspace_id,
                user_id=user_id,
                job_id=job_id,
                item_id=item.id,
                status="queued",
                error_code=None,
                error_message=None,
            )
        progress = (
            int(round((job.completed_items + job.skipped_items) / job.total_items * 100))
            if job.total_items
            else 0
        )
        return self.learning_store.update_job(
            workspace_id=workspace_id,
            user_id=user_id,
            job_id=job_id,
            status="queued",
            progress=progress,
            failed_items=0,
            started_at=None,
            finished_at=None,
            error_code=None,
            error_message=None,
        )

    def disconnect(self, workspace_id: str, user_id: str) -> None:
        self.learning_store.expire_online_jobs(workspace_id, user_id)
        self.learning_store.revoke_connection(workspace_id, user_id)

    def _authorize_login(
        self,
        login_id: str,
        workspace_id: str,
        user_id: str,
    ) -> None:
        self._sweep_login_owners()
        with self._login_lock:
            owner = self._login_owners.get(login_id)
        if owner is None or owner[:2] != (workspace_id, user_id):
            raise ValueError("login_not_found")

    def _forget_login(self, login_id: str) -> None:
        with self._login_lock:
            self._login_owners.pop(login_id, None)

    def _sweep_login_owners(self) -> None:
        now = datetime.now(UTC)
        with self._login_lock:
            expired = [
                login_id
                for login_id, (_workspace, _user, expires_at) in (
                    self._login_owners.items()
                )
                if datetime.fromisoformat(expires_at) <= now
            ]
            for login_id in expired:
                self._login_owners.pop(login_id)
        for login_id in expired:
            self.adapter.cancel_login(login_id)
