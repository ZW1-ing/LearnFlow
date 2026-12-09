import base64
import hashlib
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from threading import Event
from types import SimpleNamespace

import httpx
import pytest

from app.chaoxing_adapter import ChaoxingAdapterError
from app.knowledge_store import KnowledgeStore
from app.learning_domain import FolderMapping, PreviewCourse, PreviewFile
from app.learning_service import LearningService
from app.learning_store import LearningStore
from app.learning_worker import LearningWorker


def _file(identifier):
    return PreviewFile(
        id=identifier, name=f"{identifier}.md", extension=".md",
        remote_url=f"https://mooc1.chaoxing.com/files/{identifier}.md",
    )


def _batch(documents, read, total, next_offset, videos=()):
    return SimpleNamespace(
        documents=[_file(identifier) for identifier in documents],
        video_links=list(videos), chapters_read=read, chapters_total=total,
        next_offset=next_offset,
    )


class ChapterAdapter:
    enabled = True

    def __init__(self):
        self.offsets = []
        self.batches = {
            0: _batch(["chapter-one"], 5, 7, 5, ["https://mooc1.chaoxing.com/video/one"]),
            5: _batch(["chapter-one", "chapter-two"], 7, 7, None, ["https://mooc1.chaoxing.com/video/two"]),
        }
        self.material_documents = ["material"]
        self.material_videos = ["https://mooc1.chaoxing.com/video/material"]

    def catalog(self, _cookies):
        return [PreviewCourse(id="100:200", title="课程", cpi="private-cpi")]

    def chapter_materials(self, cookies, *, course_id, class_id, cpi, title, teacher, offset, max_chapters):
        assert cookies == {"auth": "private-cookie"}
        assert (course_id, class_id, cpi, max_chapters) == ("100", "200", "private-cpi", 5)
        self.offsets.append(offset)
        result = self.batches[offset]
        if isinstance(result, Exception):
            raise result
        return result

    def course_materials(self, _cookies, **_kwargs):
        return PreviewCourse(
            id="100:200", title="课程", documents=[_file(value) for value in self.material_documents],
            video_links=self.material_videos,
        )

    def download(self, _cookies, _url, destination, *, expected_size):
        payload = b"# Chapter\n\nChapter attachment body."
        destination.parent.mkdir(parents=True, exist_ok=True)
        destination.write_bytes(payload)
        return hashlib.sha256(payload).hexdigest()


def _service(tmp_path):
    knowledge = KnowledgeStore(tmp_path / "db.sqlite3", tmp_path / "uploads")
    knowledge.initialize()
    learning = LearningStore(tmp_path / "db.sqlite3", b"k" * 32)
    learning.initialize()
    _connect(learning)
    adapter = ChapterAdapter()
    return LearningService(learning, adapter, knowledge)


def _connect(store, workspace="w", user="u"):
    store.save_connection(
        workspace_id=workspace, user_id=user, remote_nickname="Synthetic",
        cookies={"auth": "private-cookie"},
        expires_at=(datetime.now(UTC) + timedelta(hours=1)).isoformat(),
    )


def test_two_chapter_batches_merge_and_completed_repeat_is_idempotent(tmp_path):
    service = _service(tmp_path)
    preview = service.create_preview("w", "u")

    partial = service.load_course_chapters("w", "u", preview.id, "100:200")
    course = partial.courses[0]
    assert (course.chapters_read, course.chapters_total, course.chapters_next_offset) == (5, 7, 5)
    assert course.contents_loaded is False
    assert [(file.id, file.source) for file in course.documents] == [("chapter-one", "chapter")]

    complete = service.load_course_chapters("w", "u", preview.id, "100:200")
    repeated = service.load_course_chapters("w", "u", preview.id, "100:200")

    assert service.adapter.offsets == [0, 5]
    assert repeated == complete
    assert (complete.courses[0].chapters_read, complete.courses[0].chapters_next_offset) == (7, None)
    assert [file.id for file in complete.courses[0].documents] == ["chapter-one", "chapter-two"]
    assert len(complete.courses[0].video_links) == 2


def test_zero_chapters_is_complete_without_marking_materials_read(tmp_path):
    service = _service(tmp_path)
    service.adapter.batches[0] = _batch([], 0, 0, None)
    preview = service.create_preview("w", "u")

    complete = service.load_course_chapters("w", "u", preview.id, "100:200")
    service.load_course_chapters("w", "u", preview.id, "100:200")

    course = complete.courses[0]
    assert (course.chapters_read, course.chapters_total, course.chapters_next_offset) == (0, 0, None)
    assert course.contents_loaded is False
    assert service.adapter.offsets == [0]


def test_failed_batch_retains_progress_and_retries_same_offset(tmp_path):
    service = _service(tmp_path)
    preview = service.create_preview("w", "u")
    partial = service.load_course_chapters("w", "u", preview.id, "100:200")
    second = service.adapter.batches[5]
    service.adapter.batches[5] = ChaoxingAdapterError("upstream_timeout")

    with pytest.raises(ChaoxingAdapterError, match="upstream_timeout"):
        service.load_course_chapters("w", "u", preview.id, "100:200")

    assert service.learning_store.get_preview("w", "u", preview.id) == partial
    service.adapter.batches[5] = second
    complete = service.load_course_chapters("w", "u", preview.id, "100:200")
    assert complete.courses[0].chapters_read == 7
    assert service.adapter.offsets == [0, 5, 5]


def test_partial_chapter_progress_survives_store_restart_and_dialog_reopen(tmp_path):
    service = _service(tmp_path)
    preview = service.create_preview("w", "u")
    service.load_course_chapters("w", "u", preview.id, "100:200")
    service.learning_store.close()
    service.learning_store.initialize()

    reopened = service.create_preview("w", "u")
    course = reopened.courses[0]
    assert (course.chapters_read, course.chapters_next_offset) == (5, 5)
    assert course.contents_loaded is False
    assert course.documents[0].source == "chapter"
    complete = service.load_course_chapters("w", "u", reopened.id, "100:200")
    assert complete.courses[0].chapters_read == 7
    assert service.adapter.offsets == [0, 5]


def test_reopen_combines_latest_materials_with_chapter_progress_from_older_preview(tmp_path):
    service = _service(tmp_path)
    older = service.create_preview("w", "u")
    service.load_course_chapters("w", "u", older.id, "100:200")
    newer = service.create_preview("w", "u")
    service.adapter.material_documents = ["latest-material"]
    service.load_course_documents("w", "u", newer.id, "100:200")
    service.load_course_chapters("w", "u", older.id, "100:200")

    reopened = service.create_preview("w", "u")

    course = reopened.courses[0]
    assert {file.id for file in course.documents} == {"latest-material", "chapter-one", "chapter-two"}
    assert (course.chapters_read, course.chapters_total, course.chapters_next_offset) == (7, 7, None)
    assert course.contents_loaded is True
    service.load_course_chapters("w", "u", reopened.id, "100:200")
    assert service.adapter.offsets == [0, 5]


def test_materials_refresh_preserves_chapters_and_deduplicates_shared_files_and_videos(tmp_path):
    service = _service(tmp_path)
    preview = service.create_preview("w", "u")
    service.load_course_documents("w", "u", preview.id, "100:200")
    service.adapter.batches[0] = _batch(
        ["material", "chapter-one"], 5, 7, 5,
        ["https://mooc1.chaoxing.com/video/material", "https://mooc1.chaoxing.com/video/chapter"],
    )
    combined = service.load_course_chapters("w", "u", preview.id, "100:200")
    assert len(combined.courses[0].documents) == 2
    assert len(combined.courses[0].video_links) == 2
    service.adapter.material_documents = ["material-new"]
    service.adapter.material_videos = ["https://mooc1.chaoxing.com/video/material-new"]

    refreshed = service.load_course_documents("w", "u", preview.id, "100:200")

    course = refreshed.courses[0]
    assert {file.id for file in course.documents} == {"material-new", "material", "chapter-one"}
    assert set(course.video_links) == {
        "https://mooc1.chaoxing.com/video/material-new",
        "https://mooc1.chaoxing.com/video/material", "https://mooc1.chaoxing.com/video/chapter",
    }
    assert (course.chapters_read, course.chapters_next_offset) == (5, 5)
    assert course.contents_loaded is True


def test_materials_refresh_updates_shared_attachment_metadata_without_losing_chapter_scope(tmp_path):
    service = _service(tmp_path)
    service.adapter.batches[0] = _batch(["shared"], 5, 7, 5)
    preview = service.create_preview("w", "u")
    service.load_course_chapters("w", "u", preview.id, "100:200")
    fresh = _file("shared").model_copy(update={"remote_url": "https://mooc1.chaoxing.com/files/refreshed.md"})
    service.adapter.course_materials = lambda *_args, **_kwargs: PreviewCourse(
        id="100:200", title="课程", documents=[fresh],
    )

    updated = service.load_course_documents("w", "u", preview.id, "100:200")

    assert len(updated.courses[0].documents) == 1
    assert updated.courses[0].documents[0].remote_url == "https://mooc1.chaoxing.com/files/refreshed.md"
    service.adapter.material_documents = []
    service.adapter.course_materials = lambda *_args, **_kwargs: PreviewCourse(id="100:200", title="课程")
    retained = service.load_course_documents("w", "u", preview.id, "100:200")
    assert retained.courses[0].documents[0].id == "shared"


def test_fresh_catalog_materials_win_over_cached_chapter_copy_of_shared_file(tmp_path):
    service = _service(tmp_path)
    service.adapter.batches[0] = _batch(["shared"], 5, 7, 5)
    preview = service.create_preview("w", "u")
    service.load_course_chapters("w", "u", preview.id, "100:200")
    fresh = _file("shared").model_copy(update={"remote_url": "https://mooc1.chaoxing.com/files/fresh.md"})
    service.adapter.catalog = lambda _cookies: [PreviewCourse(
        id="100:200", title="Renamed", cpi="fresh-cpi", documents=[fresh],
    )]

    reopened = service.create_preview("w", "u")

    course = reopened.courses[0]
    assert course.documents[0].remote_url == "https://mooc1.chaoxing.com/files/fresh.md"
    assert course.contents_loaded is True
    assert (course.title, course.cpi, course.chapters_next_offset) == ("Renamed", "fresh-cpi", 5)


def test_foreign_preview_and_replaced_connection_never_read_chapters(tmp_path):
    service = _service(tmp_path)
    preview = service.create_preview("w", "u")
    _connect(service.learning_store, "other", "other")
    with pytest.raises(ValueError, match="^preview_not_found$"):
        service.load_course_chapters("other", "other", preview.id, "100:200")
    _connect(service.learning_store)
    with pytest.raises(ValueError, match="^preview_not_found$"):
        service.load_course_chapters("w", "u", preview.id, "100:200")
    assert service.adapter.offsets == []


@pytest.mark.parametrize("disconnect", [False, True])
def test_inflight_chapter_result_cannot_commit_after_connection_changes(tmp_path, disconnect):
    service = _service(tmp_path)
    preview = service.create_preview("w", "u")
    original = service.adapter.chapter_materials

    def replace_connection(*args, **kwargs):
        result = original(*args, **kwargs)
        if disconnect:
            service.disconnect("w", "u")
        else:
            _connect(service.learning_store)
        return result

    service.adapter.chapter_materials = replace_connection
    with pytest.raises(ValueError, match="^session_expired$"):
        service.load_course_chapters("w", "u", preview.id, "100:200")
    retained = service.learning_store.get_preview("w", "u", preview.id)
    assert retained.total_documents == 0
    assert retained.courses[0].chapters_total is None


@pytest.mark.parametrize("separate_store", [False, True])
def test_late_concurrent_batch_cannot_overwrite_advanced_offset(tmp_path, separate_store):
    service = _service(tmp_path)
    preview = service.create_preview("w", "u")
    active_service = service
    if separate_store:
        other_store = LearningStore(tmp_path / "db.sqlite3", b"k" * 32)
        other_store.initialize()
        active_service = LearningService(other_store, service.adapter, service.knowledge_store)
    entered = Event()
    release = Event()
    original = service.adapter.chapter_materials

    def delayed(*args, **kwargs):
        if not entered.is_set():
            entered.set()
            assert release.wait(timeout=5)
            return _batch(["late-stale-file"], 5, 7, 5)
        return original(*args, **kwargs)

    service.adapter.chapter_materials = delayed
    with ThreadPoolExecutor(max_workers=2) as pool:
        pending = pool.submit(service.load_course_chapters, "w", "u", preview.id, "100:200")
        assert entered.wait(timeout=5)
        try:
            active_service.load_course_chapters("w", "u", preview.id, "100:200")
            active_service.load_course_chapters("w", "u", preview.id, "100:200")
        finally:
            release.set()
        late = pending.result(timeout=5)

    assert late.courses[0].chapters_read == 7
    assert [file.id for file in late.courses[0].documents] == ["chapter-one", "chapter-two"]


def test_chapter_attachment_can_be_selected_and_imported(tmp_path):
    service = _service(tmp_path)
    preview = service.create_preview("w", "u")
    service.load_course_chapters("w", "u", preview.id, "100:200")
    job = service.create_import("w", "u", preview.id, [FolderMapping(
        preview_course_id="100:200", selected_document_ids=["chapter-one"], include_video_links=False,
    )])

    LearningWorker(service, runtime_dir=tmp_path).run_once(job_id=job.id)

    item = service.learning_store.list_job_items("w", "u", job.id)[0]
    assert item.status == "completed"
    asset = service.knowledge_store.get_asset(item.asset_id, "w")
    assert asset.file_available is True
    assert "attachment body" in asset.content


@pytest.mark.asyncio
async def test_chapter_api_uses_server_offset_and_keeps_private_metadata_private(tmp_path, monkeypatch):
    monkeypatch.setenv("LEARNFLOW_CHAOXING_ENABLED", "true")
    monkeypatch.setenv("LEARNFLOW_CONNECTOR_KEY", base64.urlsafe_b64encode(b"k" * 32).decode())
    from app.main import create_app

    adapter = ChapterAdapter()
    app = create_app(tmp_path, learning_adapter=adapter)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        response = await client.post("/api/auth/register", json={
            "name": "Synthetic", "email": "chapter@example.com", "password": "SyntheticTest123!",
        })
        assert response.status_code == 201
        identity = (await client.get("/api/auth/me")).json()
        _connect(app.state.learning_store, identity["workspace"]["id"], identity["user"]["id"])
        preview = (await client.post("/api/learning/chaoxing/previews")).json()

        response = await client.post(
            f"/api/learning/chaoxing/previews/{preview['id']}/courses/100:200/chapters",
            json={"offset": 999},
        )

        assert response.status_code == 200
        course = response.json()["courses"][0]
        assert (course["chaptersRead"], course["chaptersTotal"], course["chaptersNextOffset"]) == (5, 7, 5)
        assert course["documents"][0]["source"] == "chapter"
        assert adapter.offsets == [0]
        assert "private-cpi" not in response.text
        assert "private-cookie" not in response.text
        assert "chapterVideoLinks" not in course
        assert "chapterFileIds" not in course
