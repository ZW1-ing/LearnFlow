import base64
import hashlib
import io
from datetime import UTC, datetime, timedelta
from zipfile import ZipFile

import httpx
import pytest

from app.learning_domain import (
    FinishLogin,
    PreviewCourse,
    PreviewFile,
    QrLoginTicket,
)
from app.main import create_app

PNG_BYTES = b"\x89PNG\r\n\x1a\n" + b"0" * 32


class FakeLearningAdapter:
    enabled = True

    def __init__(self):
        self.logins: set[str] = set()
        self.connected: set[str] = set()

    def start_login(self):
        login_id = f"login-{len(self.logins) + 1}"
        self.logins.add(login_id)
        return QrLoginTicket(
            id=login_id,
            qr_png=PNG_BYTES,
            expires_at=(datetime.now(UTC) + timedelta(minutes=5)).isoformat(),
        )

    def qr_image(self, login_id):
        assert login_id in self.logins
        return PNG_BYTES

    def refresh_login(self, login_id):
        assert login_id in self.logins
        return QrLoginTicket(
            id=login_id,
            qr_png=PNG_BYTES,
            expires_at=(datetime.now(UTC) + timedelta(minutes=5)).isoformat(),
            revision=1,
        )

    def login_status(self, login_id):
        if login_id not in self.logins:
            raise ValueError("login_not_found")
        self.connected.add(login_id)
        return FinishLogin(status="connected", remote_nickname="张同学")

    def take_cookies(self, login_id):
        assert login_id in self.connected
        self.logins.remove(login_id)
        self.connected.remove(login_id)
        return {"auth": "session-token"}

    def cancel_login(self, login_id):
        self.logins.discard(login_id)
        self.connected.discard(login_id)

    def catalog(self, cookies):
        assert cookies == {"auth": "session-token"}
        return [
            PreviewCourse(
                id="remote-course",
                title="大学物理",
                documents=[
                    PreviewFile(
                        id="remote-file",
                        name="力学.md",
                        extension=".md",
                        size_bytes=20,
                        supported=True,
                        remote_url="https://mooc1.chaoxing.com/files/mechanics.md",
                    )
                ],
            )
        ]

    def download(self, cookies, source_url, destination, *, expected_size=0):
        content = "# 力学\n\n牛顿运动定律。".encode()
        destination.parent.mkdir(parents=True, exist_ok=True)
        destination.write_bytes(content)
        import hashlib

        return hashlib.sha256(content).hexdigest()


def _enable_connector(monkeypatch):
    monkeypatch.setenv("LEARNFLOW_CHAOXING_ENABLED", "true")
    monkeypatch.setenv(
        "LEARNFLOW_CONNECTOR_KEY",
        base64.urlsafe_b64encode(b"k" * 32).decode(),
    )


async def _client_for(app, base_url="http://test"):
    return httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app),
        base_url=base_url,
        follow_redirects=True,
    )


async def _register(client, email="owner@example.com"):
    return await client.post(
        "/api/auth/register",
        json={
            "name": "学习用户",
            "email": email,
            "password": "EnterprisePass123!",
        },
    )


@pytest.mark.asyncio
async def test_learning_api_is_private(tmp_path, monkeypatch):
    _enable_connector(monkeypatch)
    app = create_app(tmp_path, learning_adapter=FakeLearningAdapter())
    async with await _client_for(app) as client:
        response = await client.get("/api/learning/chaoxing/status")

    assert response.status_code == 401


@pytest.mark.asyncio
async def test_connector_disabled_fails_closed(tmp_path, monkeypatch):
    monkeypatch.delenv("LEARNFLOW_CHAOXING_ENABLED", raising=False)
    app = create_app(tmp_path, learning_adapter=FakeLearningAdapter())
    async with await _client_for(app) as client:
        await _register(client)
        status = await client.get("/api/learning/chaoxing/status")
        login = await client.post("/api/learning/chaoxing/login")

    assert status.status_code == 200
    assert status.json()["enabled"] is False
    assert login.status_code == 503
    assert login.json()["detail"] == "connector_disabled"


@pytest.mark.asyncio
async def test_qr_preview_import_and_job_flow(tmp_path, monkeypatch):
    _enable_connector(monkeypatch)
    fake = FakeLearningAdapter()
    app = create_app(tmp_path, learning_adapter=fake)
    async with await _client_for(app) as client:
        await _register(client)
        started = await client.post("/api/learning/chaoxing/login")
        assert started.status_code == 201
        login_id = started.json()["id"]

        qr = await client.get(
            f"/api/learning/chaoxing/login/{login_id}/qr"
        )
        finished = await client.get(
            f"/api/learning/chaoxing/login/{login_id}"
        )
        status = await client.get("/api/learning/chaoxing/status")
        preview = await client.post("/api/learning/chaoxing/previews")

        assert qr.status_code == 200
        assert qr.content.startswith(b"\x89PNG")
        assert finished.status_code == 200
        assert finished.json()["status"] == "connected"
        assert status.json()["connection"]["remoteNickname"] == "张同学"
        assert preview.status_code == 201
        preview_payload = preview.json()
        assert preview_payload["totalDocuments"] == 1
        assert "remoteUrl" not in str(preview_payload)

        created = await client.post(
            "/api/learning/imports",
            json={
                "previewId": preview_payload["id"],
                "mappings": [
                    {
                        "previewCourseId": "remote-course",
                        "mode": "new",
                        "folderTitle": "大学物理（学习通）",
                    }
                ],
            },
        )
        assert created.status_code == 201
        job_id = created.json()["id"]
        detail = await client.get(f"/api/learning/imports/{job_id}")
        assert detail.status_code == 200
        assert detail.json()["job"]["totalItems"] == 1
        assert len(detail.json()["items"]) == 1

        cancelled = await client.post(
            f"/api/learning/imports/{job_id}/cancel"
        )
        assert cancelled.status_code == 200
        assert cancelled.json()["status"] == "cancelled"


@pytest.mark.asyncio
async def test_each_course_can_be_read_without_spending_the_course_list_quota(
    tmp_path, monkeypatch,
):
    class MultipleCoursesAdapter(FakeLearningAdapter):
        def __init__(self):
            super().__init__()
            self.read_courses = []

        def catalog(self, cookies):
            return [
                PreviewCourse(id=f"{100 + index}:200", title=f"课程 {index + 1}")
                for index in range(8)
            ]

        def course_documents(
            self, cookies, *, course_id, class_id, cpi, title, teacher,
        ):
            assert cookies == {"auth": "session-token"}
            assert class_id == "200"
            self.read_courses.append(course_id)
            return PreviewCourse(id=f"{course_id}:{class_id}", title=title)

    _enable_connector(monkeypatch)
    fake = MultipleCoursesAdapter()
    app = create_app(tmp_path, learning_adapter=fake)
    async with await _client_for(app) as client:
        await _register(client)
        login = await client.post("/api/learning/chaoxing/login")
        finished = await client.get(
            f"/api/learning/chaoxing/login/{login.json()['id']}"
        )
        assert finished.status_code == 200
        preview = await client.post("/api/learning/chaoxing/previews")
        assert preview.status_code == 201
        payload = preview.json()
        for course in payload["courses"]:
            read = await client.post(
                f"/api/learning/chaoxing/previews/{payload['id']}"
                f"/courses/{course['id']}/documents"
            )
            assert read.status_code == 200
            loaded = next(item for item in read.json()["courses"] if item["id"] == course["id"])
            assert loaded["contentsLoaded"] is True

        for _ in range(4):
            listed = await client.post("/api/learning/chaoxing/previews")
            assert listed.status_code == 201
        throttled = await client.post("/api/learning/chaoxing/previews")
        assert throttled.status_code == 429
        assert int(throttled.headers["Retry-After"]) > 0

        refreshed = await client.post(
            f"/api/learning/chaoxing/previews/{payload['id']}/courses/100:200/documents"
        )
        assert refreshed.status_code == 200

    assert fake.read_courses == [str(100 + index) for index in range(8)] + ["100"]


@pytest.mark.asyncio
async def test_login_and_job_are_hidden_from_other_users(tmp_path, monkeypatch):
    _enable_connector(monkeypatch)
    app = create_app(tmp_path, learning_adapter=FakeLearningAdapter())
    async with await _client_for(app) as first, await _client_for(app) as second:
        await _register(first, "first@example.com")
        await _register(second, "second@example.com")

        login = await first.post("/api/learning/chaoxing/login")
        login_id = login.json()["id"]
        foreign_qr = await second.get(
            f"/api/learning/chaoxing/login/{login_id}/qr"
        )
        foreign_status = await second.get(
            f"/api/learning/chaoxing/login/{login_id}"
        )

    assert foreign_qr.status_code == 404
    assert foreign_status.status_code == 404


@pytest.mark.asyncio
async def test_two_users_scan_and_extract_their_own_selected_files(tmp_path, monkeypatch):
    class SeparateAccounts(FakeLearningAdapter):
        def qr_image(self, login_id):
            return super().qr_image(login_id) + login_id.encode()

        def login_status(self, login_id):
            super().login_status(login_id)
            return FinishLogin(status="connected", remote_nickname=f"学习通 {login_id}")

        def take_cookies(self, login_id):
            super().take_cookies(login_id)
            return {"auth": login_id}

        def catalog(self, cookies):
            return [
                PreviewCourse(
                    id="shared-course-id",
                    title=f"课程 {cookies['auth']}",
                    documents=[
                        PreviewFile(
                            id=key,
                            name=f"{key}.md",
                            extension=".md",
                            remote_url=f"https://mooc1.chaoxing.com/files/{key}.md",
                        )
                        for key in ("notes", "appendix")
                    ],
                    video_links=["https://mooc1.chaoxing.com/video"],
                )
            ]

        def download(self, cookies, source_url, destination, *, expected_size=0):
            assert source_url.endswith("/notes.md")
            text = f"# 课堂笔记\n\n{cookies['auth']} 的私有资料。".encode()
            destination.parent.mkdir(parents=True, exist_ok=True)
            destination.write_bytes(text)
            return hashlib.sha256(text).hexdigest()

    _enable_connector(monkeypatch)
    app = create_app(tmp_path, learning_adapter=SeparateAccounts())
    async with await _client_for(app) as first, await _client_for(app) as second:
        identities = [
            (await _register(client, f"scan-{number}@example.com")).json()
            for number, client in enumerate((first, second), start=1)
        ]
        base = "/api/learning/chaoxing"
        tickets = [(await client.post(f"{base}/login")).json()["id"] for client in (first, second)]
        assert tickets[0] != tickets[1]
        first_qr, second_qr = [
            await client.get(f"{base}/login/{ticket}/qr")
            for client, ticket in zip((first, second), tickets, strict=True)
        ]
        assert first_qr.status_code == second_qr.status_code == 200
        assert first_qr.content != second_qr.content
        assert (await second.get(f"{base}/login/{tickets[0]}/qr")).status_code == 404

        previews = []
        for client, ticket in zip((first, second), tickets, strict=True):
            confirmed = await client.get(f"{base}/login/{ticket}")
            assert confirmed.status_code == 200
            assert confirmed.json()["remoteNickname"] == f"学习通 {ticket}"
            preview = await client.post(f"{base}/previews")
            assert preview.status_code == 201
            assert preview.json()["courses"][0]["title"] == f"课程 {ticket}"
            previews.append(preview.json()["id"])

        asset_ids = []
        for client, identity, ticket, preview_id, foreign_preview in zip(
            (first, second), identities, tickets, previews, reversed(previews), strict=True,
        ):
            mapping = {
                "previewCourseId": "shared-course-id",
                "selectedDocumentIds": ["notes"],
                "includeVideoLinks": False,
            }
            denied = await client.post(
                "/api/learning/imports",
                json={"previewId": foreign_preview, "mappings": [mapping]},
            )
            assert denied.status_code == 404
            invalid = await client.post(
                "/api/learning/imports",
                json={
                    "previewId": preview_id,
                    "mappings": [{**mapping, "selectedDocumentIds": ["not-in-preview"]}],
                },
            )
            assert invalid.status_code == 422
            assert invalid.json()["detail"] == "invalid_document_selection"
            created = await client.post(
                "/api/learning/imports",
                json={"previewId": preview_id, "mappings": [mapping]},
            )
            assert created.status_code == 201
            job_id = created.json()["id"]
            result = app.state.learning_worker.run_job(
                identity["workspace"]["id"], identity["user"]["id"], job_id,
            )
            assert result is not None and result.status == "completed"
            detail = (await client.get(f"/api/learning/imports/{job_id}")).json()
            assert [item["title"] for item in detail["items"]] == ["notes.md"]
            asset_id = detail["items"][0]["assetId"]
            asset_ids.append(asset_id)
            asset = (await client.get(f"/api/assets/{asset_id}")).json()
            assert asset["knowledgeCount"] == 1
            assert f"{ticket} 的私有资料。" in asset["content"]

        assert asset_ids[0] != asset_ids[1]
        assert (await first.get(f"/api/assets/{asset_ids[1]}/file")).status_code == 404
        assert (await second.get(f"/api/assets/{asset_ids[0]}/file")).status_code == 404


@pytest.mark.asyncio
async def test_zip_preview_accepts_safe_archive_and_rejects_traversal(
    tmp_path,
    monkeypatch,
):
    _enable_connector(monkeypatch)
    app = create_app(tmp_path, learning_adapter=FakeLearningAdapter())
    safe_buffer = io.BytesIO()
    with ZipFile(safe_buffer, "w") as archive:
        archive.writestr("数据结构/链表.md", "# 链表\n\n节点通过指针连接。")
    unsafe_buffer = io.BytesIO()
    with ZipFile(unsafe_buffer, "w") as archive:
        archive.writestr("../escape.md", "unsafe")

    async with await _client_for(app) as client:
        await _register(client)
        safe = await client.post(
            "/api/learning/imports/zip/previews",
            files={
                "file": (
                    "资料.zip",
                    safe_buffer.getvalue(),
                    "application/zip",
                )
            },
        )
        unsafe = await client.post(
            "/api/learning/imports/zip/previews",
            files={
                "file": (
                    "unsafe.zip",
                    unsafe_buffer.getvalue(),
                    "application/zip",
                )
            },
        )

    assert safe.status_code == 201
    assert safe.json()["totalDocuments"] == 1
    assert safe.json()["courses"][0]["title"] == "数据结构"
    assert unsafe.status_code == 422
    assert unsafe.json()["detail"] == "invalid_zip_member"


@pytest.mark.asyncio
async def test_zip_import_remains_available_when_connector_is_disabled(
    tmp_path,
    monkeypatch,
):
    monkeypatch.delenv("LEARNFLOW_CHAOXING_ENABLED", raising=False)
    app = create_app(tmp_path, learning_adapter=FakeLearningAdapter())
    buffer = io.BytesIO()
    with ZipFile(buffer, "w") as archive:
        archive.writestr("离散数学/集合.md", "# 集合\n\n确定对象的整体。")

    async with await _client_for(app) as client:
        await _register(client)
        preview = await client.post(
            "/api/learning/imports/zip/previews",
            files={
                "file": (
                    "资料.zip",
                    buffer.getvalue(),
                    "application/zip",
                )
            },
        )
        assert preview.status_code == 201
        created = await client.post(
            "/api/learning/imports",
            json={
                "previewId": preview.json()["id"],
                "mappings": [
                    {
                        "previewCourseId": preview.json()["courses"][0]["id"],
                        "mode": "new",
                    }
                ],
            },
        )
        assert created.status_code == 201
        job_id = created.json()["id"]
        identity = (await client.get("/api/auth/me")).json()
        workspace_id = identity["workspace"]["id"]
        user_id = identity["user"]["id"]
        items = app.state.learning_store.list_job_items(
            workspace_id,
            user_id,
            job_id,
        )
        app.state.learning_store.update_job_item(
            workspace_id=workspace_id,
            user_id=user_id,
            job_id=job_id,
            item_id=items[0].id,
            status="failed",
            error_code="upstream_unavailable",
        )
        app.state.learning_store.update_job(
            workspace_id=workspace_id,
            user_id=user_id,
            job_id=job_id,
            status="partial_failed",
            failed_items=1,
        )
        retried = await client.post(f"/api/learning/imports/{job_id}/retry")
        assert retried.status_code == 200
        assert retried.json()["status"] == "queued"
        app.state.learning_worker.run_once(job_id=job_id)
        detail = await client.get(f"/api/learning/imports/{job_id}")

    assert detail.status_code == 200
    assert detail.json()["job"]["status"] == "completed"
