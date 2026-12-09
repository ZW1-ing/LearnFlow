import base64
from datetime import UTC, datetime, timedelta

import httpx
import pytest

import app.chaoxing_adapter as adapter_module
from app.chaoxing_adapter import ChaoxingAdapter
from app.knowledge_store import KnowledgeStore
from app.learning_domain import FolderMapping, PreviewCourse, PreviewFile
from app.learning_service import LearningService
from app.learning_store import LearningStore
from app.main import create_app


def _catalog(
    title="Current course",
    teacher="Current teacher",
    cpi="private-access-metadata",
):
    return {
        "channelList": [
            {
                "content": {
                    "id": "200",
                    "cpi": cpi,
                    "course": {
                        "data": [
                            {
                                "id": "100",
                                "name": title,
                                "teacherfactor": teacher,
                            }
                        ]
                    },
                }
            }
        ]
    }


def _service(tmp_path, handler):
    knowledge = KnowledgeStore(tmp_path / "db.sqlite3", tmp_path / "uploads")
    knowledge.initialize()
    learning = LearningStore(tmp_path / "db.sqlite3", b"k" * 32)
    learning.initialize()
    learning.save_connection(
        workspace_id="w",
        user_id="u",
        remote_nickname="Fake account",
        cookies={"auth": "session-token"},
        expires_at=(datetime.now(UTC) + timedelta(hours=1)).isoformat(),
    )
    adapter = ChaoxingAdapter(
        client=httpx.Client(transport=httpx.MockTransport(handler)),
        course_api_url="https://mooc1-api.chaoxing.com/catalog",
        folder_url_template=(
            "https://mooc1.chaoxing.com/course"
            "?courseid={course_id}&clazzid={class_id}&cpi={cpi}"
        ),
        materials_url_template=None,
    )
    return LearningService(learning, adapter, knowledge)


def test_lazy_read_keeps_private_cpi_after_preview_store_reopens(tmp_path):
    def handler(request):
        if request.url.path == "/catalog":
            return httpx.Response(200, json=_catalog())
        if request.url.params.get("cpi") == "private-access-metadata":
            return httpx.Response(
                200, text='<a href="/files/notes.md">notes.md</a>'
            )
        return httpx.Response(403, text="access metadata missing")

    service = _service(tmp_path, handler)
    preview = service.create_preview("w", "u")
    service.learning_store.close()
    service.learning_store.initialize()

    updated = service.load_course_documents("w", "u", preview.id, "100:200")

    assert [file.name for file in updated.courses[0].documents] == ["notes.md"]
    assert "private-access-metadata" not in preview.model_dump_json(by_alias=True)
    assert "private-access-metadata" not in updated.model_dump_json(by_alias=True)


@pytest.mark.parametrize(
    ("failed_page", "failure", "error_code"),
    [
        ("course", "http", "upstream_unavailable"),
        ("course", "timeout", "upstream_timeout"),
        ("chapter", "http", "upstream_unavailable"),
        ("chapter", "timeout", "upstream_timeout"),
        ("chapter", "login", "session_expired"),
    ],
)
def test_failed_course_reads_preserve_previous_documents(
    tmp_path, failed_page, failure, error_code
):
    failing = False

    def handler(request):
        if request.url.path == "/catalog":
            return httpx.Response(200, json=_catalog())
        page = "course" if request.url.path == "/course" else "chapter"
        if failing and page == failed_page:
            if failure == "timeout":
                raise httpx.ReadTimeout("mock upstream timeout", request=request)
            if failure == "login":
                return httpx.Response(200, text="登录已过期，请使用二维码登录")
            return httpx.Response(503, text="upstream unavailable")
        if page == "course":
            return httpx.Response(
                200,
                text=(
                    '<a href="/files/notes.md">notes.md</a>'
                    '<div onclick="toOld(\'100\',\'300\',\'200\',0)"'
                    ' title="Chapter One">Chapter One</div>'
                ),
            )
        return httpx.Response(200, text="<html></html>")

    service = _service(tmp_path, handler)
    preview = service.create_preview("w", "u")
    loaded = service.load_course_documents("w", "u", preview.id, "100:200")
    assert loaded.total_documents == 1
    failing = True

    with pytest.raises(ValueError, match=f"^{error_code}$"):
        service.load_course_documents("w", "u", preview.id, "100:200")

    retained = service.learning_store.get_preview("w", "u", preview.id)
    assert retained is not None
    assert [file.name for file in retained.courses[0].documents] == ["notes.md"]


@pytest.mark.parametrize("boundary", ["chapter_limit", "page_budget", "deadline"])
def test_incomplete_chapter_reads_raise_instead_of_returning_partial_success(
    tmp_path, monkeypatch, boundary
):
    clock = [0]

    def handler(request):
        if request.url.path == "/catalog":
            return httpx.Response(200, json=_catalog())
        if request.url.path == "/course":
            if boundary == "deadline":
                clock[0] = 3
            return httpx.Response(
                200,
                text=(
                    '<div onclick="toOld(\'100\',\'300\',\'200\',0)"'
                    ' title="Chapter One">Chapter One</div>'
                    '<div onclick="toOld(\'100\',\'301\',\'200\',0)"'
                    ' title="Chapter Two">Chapter Two</div>'
                ),
            )
        return httpx.Response(200, text="<html></html>")

    if boundary == "chapter_limit":
        monkeypatch.setattr(adapter_module, "MAX_CHAPTERS_PER_COURSE", 1)
    elif boundary == "page_budget":
        monkeypatch.setattr(adapter_module, "MAX_CATALOG_TOTAL_PAGES", 1)
    else:
        monkeypatch.setattr(adapter_module, "CATALOG_DEADLINE_SECONDS", 1)
        monkeypatch.setattr(adapter_module.time, "monotonic", lambda: clock[0])
    service = _service(tmp_path, handler)
    preview = service.create_preview("w", "u")
    error_code = (
        "upstream_timeout" if boundary == "deadline" else "catalog_budget_exceeded"
    )

    with pytest.raises(ValueError, match=f"^{error_code}$"):
        service.load_course_documents("w", "u", preview.id, "100:200")


def test_successfully_empty_course_can_replace_previous_documents(tmp_path):
    empty = False

    def handler(request):
        if request.url.path == "/catalog":
            return httpx.Response(200, json=_catalog())
        return httpx.Response(
            200,
            text=(
                "<html></html>"
                if empty
                else '<a href="/files/notes.md">notes.md</a>'
            ),
        )

    service = _service(tmp_path, handler)
    preview = service.create_preview("w", "u")
    assert service.load_course_documents(
        "w", "u", preview.id, "100:200"
    ).total_documents == 1
    empty = True

    updated = service.load_course_documents("w", "u", preview.id, "100:200")

    assert updated.total_documents == 0


@pytest.mark.parametrize("disconnect", [False, True])
def test_new_connection_never_reuses_previous_account_contents(tmp_path, disconnect):
    catalog = _catalog()

    def handler(request):
        if request.url.path == "/catalog":
            return httpx.Response(200, json=catalog)
        return httpx.Response(200, text='<a href="/files/account-a.md">A.md</a>')

    service = _service(tmp_path, handler)
    preview = service.create_preview("w", "u")
    service.load_course_documents("w", "u", preview.id, "100:200")
    if disconnect:
        service.disconnect("w", "u")
    service.learning_store.save_connection(
        workspace_id="w",
        user_id="u",
        remote_nickname="Replacement account",
        cookies={"auth": "replacement-session"},
        expires_at=(datetime.now(UTC) + timedelta(hours=1)).isoformat(),
    )
    catalog = _catalog("Replacement course", "Replacement teacher", "replacement-cpi")

    reopened = service.create_preview("w", "u")

    assert reopened.courses[0].title == "Replacement course"
    assert reopened.courses[0].teacher == "Replacement teacher"
    assert reopened.courses[0].documents == []
    assert reopened.courses[0].video_links == []
    old_snapshot = service.learning_store.get_preview("w", "u", preview.id)
    assert old_snapshot is not None
    assert old_snapshot.courses[0].documents[0].name == "A.md"


def test_same_connection_reopen_keeps_documents_and_fresh_catalog_metadata(tmp_path):
    catalog = _catalog()

    def handler(request):
        if request.url.path == "/catalog":
            return httpx.Response(200, json=catalog)
        if request.url.params.get("cpi") == "updated-private-access":
            return httpx.Response(200, text='<a href="/files/new.md">new.md</a>')
        return httpx.Response(200, text='<a href="/files/notes.md">notes.md</a>')

    service = _service(tmp_path, handler)
    preview = service.create_preview("w", "u")
    service.load_course_documents("w", "u", preview.id, "100:200")
    catalog = _catalog("Renamed course", "New teacher", "updated-private-access")

    reopened = service.create_preview("w", "u")

    assert reopened.courses[0].title == "Renamed course"
    assert reopened.courses[0].teacher == "New teacher"
    assert [file.name for file in reopened.courses[0].documents] == ["notes.md"]
    refreshed = service.load_course_documents("w", "u", reopened.id, "100:200")
    assert [file.name for file in refreshed.courses[0].documents] == ["new.md"]


def test_zip_preview_cannot_supply_online_cache_contents(tmp_path):
    service = _service(
        tmp_path, lambda request: httpx.Response(200, json=_catalog())
    )
    zipped = service.create_zip_preview(
        "w",
        "u",
        "tmp/zip/archive.zip",
        [
            PreviewCourse(
                id="100:200",
                title="Unrelated ZIP course",
                documents=[
                    PreviewFile(
                        id="zip-file",
                        name="ZIP.md",
                        extension=".md",
                        archive_member="ZIP.md",
                    )
                ],
            )
        ],
    )

    online = service.create_preview("w", "u")

    assert online.courses[0].title == "Current course"
    assert online.total_documents == 0
    retained_zip = service.learning_store.get_preview("w", "u", zipped.id)
    assert retained_zip is not None
    assert retained_zip.courses[0].documents[0].archive_member == "ZIP.md"


def test_successfully_empty_read_does_not_restore_older_cached_documents(tmp_path):
    empty = False

    def handler(request):
        if request.url.path == "/catalog":
            return httpx.Response(200, json=_catalog())
        return httpx.Response(
            200,
            text=(
                "<html></html>"
                if empty
                else '<a href="/files/notes.md">notes.md</a>'
            ),
        )

    service = _service(tmp_path, handler)
    first = service.create_preview("w", "u")
    service.load_course_documents("w", "u", first.id, "100:200")
    second = service.create_preview("w", "u")
    empty = True
    service.load_course_documents("w", "u", second.id, "100:200")

    reopened = service.create_preview("w", "u")

    assert reopened.total_documents == 0
    first_snapshot = service.learning_store.get_preview("w", "u", first.id)
    assert first_snapshot is not None
    assert first_snapshot.total_documents == 1


def test_disconnect_removes_cache_eligibility_but_keeps_job_snapshot(tmp_path):
    def handler(request):
        if request.url.path == "/catalog":
            return httpx.Response(200, json=_catalog())
        return httpx.Response(200, text='<a href="/files/notes.md">notes.md</a>')

    service = _service(tmp_path, handler)
    preview = service.create_preview("w", "u")
    service.load_course_documents("w", "u", preview.id, "100:200")
    job = service.create_import(
        "w", "u", preview.id, [FolderMapping(preview_course_id="100:200")]
    )

    service.disconnect("w", "u")

    assert service.learning_store.latest_course_contents("w", "u") == {}
    snapshot = service.learning_store.get_preview("w", "u", preview.id)
    assert snapshot is not None
    assert snapshot.total_documents == 1
    retained_job = service.learning_store.get_job("w", "u", job.id)
    assert retained_job is not None
    assert retained_job.status == "session_expired"
    assert service.learning_store.list_job_items("w", "u", job.id)[0].title == "notes.md"


def test_old_connection_preview_cannot_read_using_replacement_account(tmp_path):
    def handler(request):
        if request.url.path == "/catalog":
            return httpx.Response(200, json=_catalog())
        return httpx.Response(200, text='<a href="/files/account.md">account.md</a>')

    service = _service(tmp_path, handler)
    preview = service.create_preview("w", "u")
    service.learning_store.save_connection(
        workspace_id="w",
        user_id="u",
        remote_nickname="Replacement account",
        cookies={"auth": "replacement-session"},
        expires_at=(datetime.now(UTC) + timedelta(hours=1)).isoformat(),
    )

    with pytest.raises(ValueError, match="^preview_not_found$"):
        service.load_course_documents("w", "u", preview.id, "100:200")

    retained = service.learning_store.get_preview("w", "u", preview.id)
    assert retained is not None
    assert retained.total_documents == 0


@pytest.mark.parametrize("request_kind", ["catalog", "course"])
def test_inflight_reads_cannot_return_after_connection_is_replaced(
    tmp_path, request_kind
):
    replace_connection = False

    def handler(request):
        if replace_connection:
            service.learning_store.save_connection(
                workspace_id="w",
                user_id="u",
                remote_nickname="Replacement account",
                cookies={"auth": "replacement-session"},
                expires_at=(datetime.now(UTC) + timedelta(hours=1)).isoformat(),
            )
        if request.url.path == "/catalog":
            return httpx.Response(200, json=_catalog())
        return httpx.Response(200, text='<a href="/files/notes.md">notes.md</a>')

    service = _service(tmp_path, handler)
    preview = service.create_preview("w", "u")
    replace_connection = True

    with pytest.raises(ValueError, match="^session_expired$"):
        if request_kind == "catalog":
            service.create_preview("w", "u")
        else:
            service.load_course_documents("w", "u", preview.id, "100:200")

    retained = service.learning_store.get_preview("w", "u", preview.id)
    assert retained is not None
    assert retained.total_documents == 0


def test_unread_linked_pages_cannot_be_reported_as_complete(tmp_path, monkeypatch):
    def handler(request):
        if request.url.path == "/catalog":
            return httpx.Response(200, json=_catalog())
        return httpx.Response(200, text='<a href="/materials">课程资料</a>')

    monkeypatch.setattr(adapter_module, "MAX_CATALOG_PAGES_PER_COURSE", 1)
    service = _service(tmp_path, handler)
    preview = service.create_preview("w", "u")

    with pytest.raises(ValueError, match="^catalog_budget_exceeded$"):
        service.load_course_documents("w", "u", preview.id, "100:200")


def test_video_fallback_link_does_not_publish_private_access_metadata(tmp_path):
    def handler(request):
        if request.url.path == "/catalog":
            return httpx.Response(200, json=_catalog())
        if request.url.path == "/course":
            return httpx.Response(
                200,
                text=(
                    '<div onclick="toOld(\'100\',\'300\',\'200\',0)"'
                    ' title="Chapter One">Chapter One</div>'
                ),
            )
        if request.url.path == "/knowledge/cards":
            return httpx.Response(
                200,
                text=(
                    '<div data="{&quot;objectid&quot;:&quot;video-1&quot;,'
                    '&quot;name&quot;:&quot;lecture.mp4&quot;,'
                    '&quot;type&quot;:&quot;mp4&quot;,&quot;size&quot;:8}"></div>'
                ),
            )
        return httpx.Response(200, json={})

    service = _service(tmp_path, handler)
    preview = service.create_preview("w", "u")

    updated = service.load_course_documents("w", "u", preview.id, "100:200")

    assert updated.total_video_links == 1
    assert "knowledgeid=300" in updated.courses[0].video_links[0]
    assert "private-access-metadata" not in updated.model_dump_json(by_alias=True)


@pytest.mark.asyncio
async def test_api_preserves_public_preview_shape_and_reports_failed_reads(
    tmp_path, monkeypatch
):
    unavailable = False

    def handler(request):
        if request.url.path == "/catalog":
            return httpx.Response(200, json=_catalog())
        if unavailable:
            return httpx.Response(503, text="upstream unavailable")
        return httpx.Response(200, text='<a href="/files/notes.md">notes.md</a>')

    monkeypatch.setenv("LEARNFLOW_CHAOXING_ENABLED", "true")
    monkeypatch.setenv(
        "LEARNFLOW_CONNECTOR_KEY",
        base64.urlsafe_b64encode(b"k" * 32).decode(),
    )
    adapter = ChaoxingAdapter(
        client=httpx.Client(transport=httpx.MockTransport(handler)),
        course_api_url="https://mooc1-api.chaoxing.com/catalog",
        folder_url_template=(
            "https://mooc1.chaoxing.com/course"
            "?courseid={course_id}&clazzid={class_id}&cpi={cpi}"
        ),
        materials_url_template=None,
    )
    app = create_app(tmp_path, learning_adapter=adapter)
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        registered = await client.post(
            "/api/auth/register",
            json={
                "name": "Connector test",
                "email": "connector@example.com",
                "password": "ConnectorTest123!",
            },
        )
        assert registered.status_code == 201
        identity = (await client.get("/api/auth/me")).json()
        workspace_id = identity["workspace"]["id"]
        user_id = identity["user"]["id"]
        app.state.learning_store.save_connection(
            workspace_id=workspace_id,
            user_id=user_id,
            remote_nickname="Fake account",
            cookies={"auth": "private-session-token"},
            expires_at=(datetime.now(UTC) + timedelta(hours=1)).isoformat(),
        )
        preview = await client.post("/api/learning/chaoxing/previews")
        assert preview.status_code == 201
        payload = preview.json()
        assert set(payload["courses"][0]) == {
            "id", "title", "teacher", "documents", "videoLinks", "contentsLoaded",
            "chaptersRead", "chaptersTotal", "chaptersNextOffset",
        }
        assert payload["courses"][0]["contentsLoaded"] is False
        assert payload["courses"][0]["chaptersRead"] == 0
        assert payload["courses"][0]["chaptersTotal"] is None
        assert payload["courses"][0]["chaptersNextOffset"] is None
        endpoint = (
            f"/api/learning/chaoxing/previews/{payload['id']}"
            "/courses/100:200/documents"
        )
        loaded = await client.post(endpoint)
        assert loaded.status_code == 200
        assert loaded.json()["totalDocuments"] == 1
        assert loaded.json()["courses"][0]["contentsLoaded"] is True
        unavailable = True

        failed = await client.post(endpoint)

        assert failed.status_code == 502
        assert failed.json()["detail"] == "upstream_unavailable"
        connection = app.state.learning_store.load_connection(workspace_id, user_id)
        assert connection is not None
        for response in (preview, loaded, failed):
            assert "private-access-metadata" not in response.text
            assert "private-session-token" not in response.text
            assert connection.connection_generation not in response.text
        retained = app.state.learning_store.get_preview(
            workspace_id, user_id, payload["id"]
        )
        assert retained is not None
        assert retained.total_documents == 1


def test_completed_older_preview_is_not_hidden_by_newer_unread_preview(tmp_path):
    def handler(request):
        if request.url.path == "/catalog":
            return httpx.Response(200, json=_catalog())
        return httpx.Response(200, text='<a href="/files/notes.md">notes.md</a>')

    service = _service(tmp_path, handler)
    older = service.create_preview("w", "u")
    service.create_preview("w", "u")
    service.load_course_documents("w", "u", older.id, "100:200")
    service.learning_store.close()
    service.learning_store.initialize()

    reopened = service.create_preview("w", "u")

    assert [file.name for file in reopened.courses[0].documents] == ["notes.md"]


def test_completed_empty_read_in_older_preview_replaces_newer_cached_contents(tmp_path):
    empty = False

    def handler(request):
        if request.url.path == "/catalog":
            return httpx.Response(200, json=_catalog())
        return httpx.Response(
            200,
            text=(
                "<html></html>"
                if empty
                else '<a href="/files/notes.md">notes.md</a>'
            ),
        )

    service = _service(tmp_path, handler)
    older = service.create_preview("w", "u")
    service.load_course_documents("w", "u", older.id, "100:200")
    newer = service.create_preview("w", "u")
    empty = True
    service.load_course_documents("w", "u", older.id, "100:200")
    service.learning_store.close()
    service.learning_store.initialize()

    reopened = service.create_preview("w", "u")

    assert reopened.total_documents == 0
    snapshot = service.learning_store.get_preview("w", "u", newer.id)
    assert snapshot is not None
    assert snapshot.total_documents == 1


def test_copying_stale_cached_contents_does_not_advance_read_freshness(tmp_path):
    empty = False

    def handler(request):
        if request.url.path == "/catalog":
            return httpx.Response(200, json=_catalog())
        return httpx.Response(
            200,
            text=(
                "<html></html>"
                if empty
                else '<a href="/files/notes.md">notes.md</a>'
            ),
        )

    service = _service(tmp_path, handler)
    original = service.create_preview("w", "u")
    old_contents = service.load_course_documents("w", "u", original.id, "100:200")
    empty = True
    service.load_course_documents("w", "u", original.id, "100:200")
    service.learning_store.create_preview(
        workspace_id="w",
        user_id="u",
        courses=old_contents.courses,
        expires_at=(datetime.now(UTC) + timedelta(minutes=30)).isoformat(),
    )

    reopened = service.create_preview("w", "u")

    assert reopened.total_documents == 0


def test_completed_empty_deep_catalog_does_not_reuse_cached_contents(
    tmp_path, monkeypatch
):
    empty = False

    def handler(request):
        if request.url.path == "/catalog":
            return httpx.Response(200, json=_catalog())
        return httpx.Response(
            200,
            text=(
                "<html></html>"
                if empty
                else '<a href="/files/notes.md">notes.md</a>'
            ),
        )

    service = _service(tmp_path, handler)
    preview = service.create_preview("w", "u")
    service.load_course_documents("w", "u", preview.id, "100:200")
    empty = True
    catalog = service.adapter.catalog
    monkeypatch.setattr(
        service.adapter,
        "catalog",
        lambda cookies: catalog(cookies, deep_course_ids={"100:200"}),
    )

    deep_preview = service.create_preview("w", "u")
    monkeypatch.setattr(service.adapter, "catalog", catalog)
    shallow_preview = service.create_preview("w", "u")

    assert deep_preview.total_documents == 0
    assert shallow_preview.total_documents == 0


def test_refresh_retains_root_chapters_after_visiting_an_empty_materials_page(tmp_path):
    linked = False
    empty = False

    def handler(request):
        if request.url.path == "/catalog":
            return httpx.Response(200, json=_catalog())
        if request.url.path == "/course":
            page = (
                ""
                if empty
                else (
                    '<div onclick="toOld(\'100\',\'300\',\'200\',0)"'
                    ' title="Chapter One">Chapter One</div>'
                )
            )
            if linked:
                page += '<a href="/materials">课程资料</a>'
            return httpx.Response(200, text=page)
        if request.url.path == "/materials":
            return httpx.Response(200, text="<html><body>课程资料</body></html>")
        if request.url.path == "/knowledge/cards":
            return httpx.Response(
                200,
                text=(
                    '<div data="{&quot;objectid&quot;:&quot;resource-1&quot;,'
                    '&quot;name&quot;:&quot;notes.md&quot;,'
                    '&quot;type&quot;:&quot;md&quot;,&quot;size&quot;:8}"></div>'
                ),
            )
        return httpx.Response(
            200, json={"download": "https://d0.cldisk.com/files/notes.md"}
        )

    service = _service(tmp_path, handler)
    preview = service.create_preview("w", "u")
    assert service.load_course_documents(
        "w", "u", preview.id, "100:200"
    ).total_documents == 1
    linked = True

    refreshed = service.load_course_documents("w", "u", preview.id, "100:200")

    assert [file.name for file in refreshed.courses[0].documents] == [
        "Chapter One · notes.md"
    ]
    assert refreshed.courses[0].contents_read_at is not None
    assert service.create_preview("w", "u").total_documents == 1
    empty = True
    assert service.load_course_documents(
        "w", "u", preview.id, "100:200"
    ).total_documents == 0
    assert service.create_preview("w", "u").total_documents == 0


def test_chapters_from_all_pages_are_deduplicated_before_budget_check(
    tmp_path, monkeypatch
):
    requested_chapters = []
    monkeypatch.setattr(adapter_module, "MAX_CHAPTERS_PER_COURSE", 3)
    monkeypatch.setattr(adapter_module, "MAX_CATALOG_TOTAL_PAGES", 5)

    def handler(request):
        if request.url.path == "/catalog":
            return httpx.Response(200, json=_catalog())
        if request.url.path in {"/course", "/materials"}:
            chapters = [300, 301] if request.url.path == "/course" else [301, 302]
            page = "".join(
                f'<div onclick="toOld(\'100\',\'{chapter}\',\'200\',0)"'
                f' title="Chapter {chapter}">Chapter {chapter}</div>'
                for chapter in chapters
            )
            if request.url.path == "/course":
                page += '<a href="/materials">课程资料</a>'
            return httpx.Response(200, text=page)
        if request.url.path == "/knowledge/cards":
            chapter = request.url.params["knowledgeid"]
            requested_chapters.append(chapter)
            return httpx.Response(
                200,
                text=(
                    '<div data="{&quot;objectid&quot;:&quot;'
                    f'resource-{chapter}&quot;,&quot;name&quot;:&quot;notes.md&quot;,'
                    '&quot;type&quot;:&quot;md&quot;,&quot;size&quot;:8}"></div>'
                ),
            )
        return httpx.Response(
            200, json={"download": "https://d0.cldisk.com/files/notes.md"}
        )

    service = _service(tmp_path, handler)
    preview = service.create_preview("w", "u")

    loaded = service.load_course_documents("w", "u", preview.id, "100:200")

    assert requested_chapters == ["300", "301", "302"]
    assert [file.name for file in loaded.courses[0].documents] == [
        "Chapter 300 · notes.md",
        "Chapter 301 · notes.md",
        "Chapter 302 · notes.md",
    ]


@pytest.mark.parametrize("boundary", ["per_course", "global"])
def test_visited_backlinks_at_exact_page_limit_do_not_fail_complete_read(
    tmp_path, monkeypatch, boundary
):
    if boundary == "per_course":
        monkeypatch.setattr(adapter_module, "MAX_CATALOG_PAGES_PER_COURSE", 8)
    else:
        monkeypatch.setattr(adapter_module, "MAX_CATALOG_PAGES_PER_COURSE", 9)
        monkeypatch.setattr(adapter_module, "MAX_CATALOG_TOTAL_PAGES", 8)

    def handler(request):
        if request.url.path == "/catalog":
            return httpx.Response(200, json=_catalog())
        if request.url.path == "/course":
            return httpx.Response(200, text='<a href="/materials/1">课程资料</a>')
        number = int(request.url.path.rsplit("/", 1)[-1])
        if number < 7:
            return httpx.Response(
                200, text=f'<a href="/materials/{number + 1}">课程资料</a>'
            )
        return httpx.Response(
            200,
            text=(
                '<a href="/files/notes.md">notes.md</a>'
                '<a href="/materials/1">课程资料</a>'
                '<a href="/materials/7">课程资料</a>'
            ),
        )

    service = _service(tmp_path, handler)
    preview = service.create_preview("w", "u")

    loaded = service.load_course_documents("w", "u", preview.id, "100:200")

    assert [file.name for file in loaded.courses[0].documents] == ["notes.md"]


@pytest.mark.parametrize("extension", ["md", "mp4"])
@pytest.mark.parametrize(
    ("failure", "error_code"),
    [
        ("http", "upstream_unavailable"),
        ("timeout", "upstream_timeout"),
        ("deadline", "upstream_timeout"),
        ("malformed", "upstream_changed"),
        ("login", "session_expired"),
    ],
)
def test_failed_resource_resolution_preserves_previous_download_url(
    tmp_path, monkeypatch, extension, failure, error_code
):
    failing = False
    clock = [0]
    download_url = f"https://d0.cldisk.com/files/resource.{extension}"
    monkeypatch.setattr(adapter_module, "CATALOG_DEADLINE_SECONDS", 1)
    monkeypatch.setattr(adapter_module.time, "monotonic", lambda: clock[0])

    def handler(request):
        if request.url.path == "/catalog":
            return httpx.Response(200, json=_catalog())
        if request.url.path == "/course":
            return httpx.Response(
                200,
                text=(
                    '<div onclick="toOld(\'100\',\'300\',\'200\',0)"'
                    ' title="Chapter One">Chapter One</div>'
                ),
            )
        if request.url.path == "/knowledge/cards":
            if failing and failure == "deadline":
                clock[0] = 3
            return httpx.Response(
                200,
                text=(
                    '<div data="{&quot;objectid&quot;:&quot;resource-1&quot;,'
                    f'&quot;name&quot;:&quot;resource.{extension}&quot;,'
                    f'&quot;type&quot;:&quot;{extension}&quot;,'
                    '&quot;size&quot;:8}"></div>'
                ),
            )
        if failing:
            if failure == "http":
                return httpx.Response(503, text="upstream unavailable")
            if failure == "timeout":
                raise httpx.ReadTimeout("mock resolver timeout", request=request)
            if failure == "malformed":
                return httpx.Response(200, text="<html>unexpected response</html>")
            if failure == "login":
                return httpx.Response(200, text="登录已过期，请使用二维码登录")
        return httpx.Response(200, json={"download": download_url})

    service = _service(tmp_path, handler)
    preview = service.create_preview("w", "u")
    service.load_course_documents("w", "u", preview.id, "100:200")
    failing = True

    with pytest.raises(ValueError, match=f"^{error_code}$"):
        service.load_course_documents("w", "u", preview.id, "100:200")

    retained = service.learning_store.get_preview("w", "u", preview.id)
    assert retained is not None
    if extension == "mp4":
        assert retained.courses[0].video_links == [download_url]
    else:
        assert retained.courses[0].documents[0].remote_url == download_url


@pytest.mark.parametrize("status", [200, 404, 410])
def test_unavailable_resource_keeps_intentional_chapter_link_fallback(tmp_path, status):
    def handler(request):
        if request.url.path == "/catalog":
            return httpx.Response(200, json=_catalog())
        if request.url.path == "/course":
            return httpx.Response(
                200,
                text=(
                    '<div onclick="toOld(\'100\',\'300\',\'200\',0)"'
                    ' title="Chapter One">Chapter One</div>'
                ),
            )
        if request.url.path == "/knowledge/cards":
            return httpx.Response(
                200,
                text=(
                    '<div data="{&quot;objectid&quot;:&quot;video-1&quot;,'
                    '&quot;name&quot;:&quot;lecture.mp4&quot;,'
                    '&quot;type&quot;:&quot;mp4&quot;,&quot;size&quot;:8}"></div>'
                ),
            )
        return httpx.Response(status, json={})

    service = _service(tmp_path, handler)
    preview = service.create_preview("w", "u")

    loaded = service.load_course_documents("w", "u", preview.id, "100:200")

    assert loaded.courses[0].video_links == [
        "https://mooc1.chaoxing.com/knowledge/cards"
        "?clazzid=200&courseid=100&ut=s&num=0&knowledgeid=300#video-1"
    ]
