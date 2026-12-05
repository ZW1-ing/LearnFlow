import asyncio
from io import BytesIO

import httpx
import pytest
from PIL import Image
from pypdf import PdfWriter

from app.ingestion import TextExtraction
from app.main import create_app


async def _client_for(tmp_path):
    app = create_app(data_dir=tmp_path)
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(
        transport=transport,
        base_url="http://test",
    ) as registration_client:
        registration = await registration_client.post(
            "/api/auth/register",
            json={
                "name": "知识库测试用户",
                "email": f"knowledge-{tmp_path.name}@example.com",
                "password": "EnterprisePass123!",
            },
        )
    assert registration.status_code == 201
    cookie = registration.headers["set-cookie"].split(";", 1)[0]
    return httpx.AsyncClient(
        transport=transport,
        base_url="http://test",
        headers={"Cookie": cookie},
    )


@pytest.mark.asyncio
async def test_workspace_assets_browse_pages_all_kinds_and_statuses(tmp_path, monkeypatch):
    app = create_app(data_dir=tmp_path)
    transport = httpx.ASGITransport(app=app)
    stamp = "2026-11-22T10:00:00+00:00"
    monkeypatch.setattr("app.knowledge_store.utc_now", lambda: stamp)
    monkeypatch.setattr("app.ingestion._ocr_image", lambda _path: "")

    async def register(client: httpx.AsyncClient, label: str) -> str:
        response = await client.post(
            "/api/auth/register",
            json={
                "name": label,
                "email": f"{label}@example.com",
                "password": "EnterprisePass123!",
            },
        )
        assert response.status_code == 201
        return response.json()["workspace"]["id"]

    async with (
        httpx.AsyncClient(transport=transport, base_url="http://test") as bootstrap,
        httpx.AsyncClient(transport=transport, base_url="http://test") as client,
        httpx.AsyncClient(transport=transport, base_url="http://test") as other,
    ):
        assert (await client.get("/api/assets")).status_code == 401
        await register(bootstrap, "demo-owner")  # keep seeded examples out of both test workspaces
        workspace_id = await register(client, "browse-owner")
        assert await register(other, "other-owner") != workspace_id
        assert (await client.get("/api/assets")).json() == {"items": [], "total": 0}
        course = (await client.post("/api/courses", json={"title": "实验课"})).json()
        other_course = (await client.post("/api/courses", json={"title": "课外阅读"})).json()
        other_workspace_course = (await other.get("/api/courses")).json()["items"][0]

        notes = []
        for index in range(23):
            parent_id = (course if index % 2 == 0 else other_course)["id"]
            note = await client.post(
                f"/api/courses/{parent_id}/notes",
                json={"title": f"复习笔记 {index}", "content": "资料正文不应出现在列表中。", "tags": ["复习"]},
            )
            assert note.status_code == 201
            notes.append(note.json())

        # Insert a newer photo before the final tied rows to test both parts of the sort.
        stamp = "2026-11-22T11:00:00+00:00"
        picture = BytesIO()
        Image.new("RGB", (32, 32), "white").save(picture, format="PNG")
        upload = await client.post(
            f"/api/courses/{course['id']}/assets",
            files={"file": ("lab.png", picture.getvalue(), "image/png")},
            data={"title": "无文字的实验图", "tags": "照片,实验"},
        )
        assert upload.status_code == 201
        photo = upload.json()
        hidden = await other.post(
            f"/api/courses/{other_workspace_course['id']}/notes",
            json={"title": "另一个空间的笔记", "content": "这个空间的数据仅属于该账号。"},
        )
        assert hidden.status_code == 201

        stamp = "2026-11-22T10:00:00+00:00"
        new_files = [
            app.state.knowledge_store.create_asset(
                course_id=course["id"],
                workspace_id=workspace_id,
                kind="file",
                title=f"{status}.pdf",
                original_name=f"{status}.pdf",
                mime_type="application/pdf",
                file_relpath=None,
                extraction=TextExtraction(text="", status=status, error=error),
                tags=[],
            )
            for status, error in (("processing", None), ("failed", "raw extraction error"))
        ]

        first_page = await client.get("/api/assets")
        assert first_page.status_code == 200
        second_page = await client.get("/api/assets", params={"limit": 24, "offset": 24})
        assert second_page.status_code == 200
        first, second = first_page.json(), second_page.json()
        assert first["total"] == second["total"] == 26
        assert len(first["items"]) == 24
        assert len(second["items"]) == 2
        items = first["items"] + second["items"]
        assert [item["id"] for item in items] == [
            photo["id"], *[item.id for item in reversed(new_files)], *[item["id"] for item in reversed(notes)]
        ]
        assert set(items[0]) == {
            "id", "courseId", "courseTitle", "kind", "title", "status", "tags", "createdAt", "knowledgeCount",
        }
        assert items[0]["courseTitle"] == "实验课"
        assert items[0]["kind"] == "image"
        assert items[0]["status"] == "ready_image_only"
        assert items[0]["tags"] == ["照片", "实验"]
        assert items[0]["knowledgeCount"] == 0
        assert [item["status"] for item in items[1:3]] == ["failed", "processing"]
        assert all(item["knowledgeCount"] == 0 for item in items[1:3])
        assert items[3]["knowledgeCount"] == notes[-1]["knowledgeCount"] > 0
        assert items[4]["courseTitle"] == "课外阅读"
        assert (await client.get("/api/assets", params={"limit": 1, "offset": 1})).json() == {
            "items": [items[1]],
            "total": 26,
        }
        assert (await client.get("/api/assets", params={"offset": 2**63})).json() == {"items": [], "total": 26}
        other_page = await other.get("/api/assets")
        assert other_page.status_code == 200
        assert other_page.json()["total"] == 1
        assert [item["id"] for item in other_page.json()["items"]] == [hidden.json()["id"]]


@pytest.mark.asyncio
async def test_workspace_assets_browse_validates_page_parameters(tmp_path):
    async with await _client_for(tmp_path) as client:
        for params in ({"limit": 0}, {"limit": 101}, {"limit": "invalid"}, {"offset": -1}):
            response = await client.get("/api/assets", params=params)
            assert response.status_code == 422


@pytest.mark.asyncio
async def test_course_upload_search_and_asset_detail(tmp_path):
    async with await _client_for(tmp_path) as client:
        overview = (await client.get("/api/knowledge/overview")).json()
        assert overview["courseCount"] == 1
        assert overview["courses"][0]["title"] == "人工智能导论"

        created = await client.post(
            "/api/courses",
            json={"title": "算法", "description": "搜索与图"},
        )
        assert created.status_code == 201
        course = created.json()

        upload = await client.post(
            f"/api/courses/{course['id']}/assets",
            files={
                "file": (
                    "bfs.md",
                    "# BFS\n\n广度优先搜索使用队列。".encode(),
                    "text/markdown",
                )
            },
            data={"title": "BFS 课堂笔记", "tags": "图论,搜索"},
        )
        assert upload.status_code == 201
        asset = upload.json()
        assert asset["courseTitle"] == "算法"
        assert asset["knowledgeCount"] == 1
        assert asset["status"] == "ready"
        assert asset["chunks"][0]["title"] == "BFS"

        detail = await client.get(f"/api/assets/{asset['id']}")
        assert detail.status_code == 200
        assert detail.json()["chunks"][0]["courseTitle"] == "算法"

        source_file = await client.get(f"/api/assets/{asset['id']}/file")
        assert source_file.status_code == 200
        assert "广度优先搜索" in source_file.text

        search = await client.get(
            "/api/knowledge/search",
            params={"q": "队列", "tag": "图论"},
        )
        assert search.status_code == 200
        payload = search.json()
        assert payload["total"] == 1
        assert payload["items"][0]["assetTitle"] == "BFS 课堂笔记"


@pytest.mark.asyncio
async def test_notes_course_update_and_delete_flow(tmp_path):
    async with await _client_for(tmp_path) as client:
        course = (
            await client.post("/api/courses", json={"title": "编译原理"})
        ).json()
        note_response = await client.post(
            f"/api/courses/{course['id']}/notes",
            json={
                "title": "语法分析",
                "content": "语法分析把词法单元组织成语法树。",
                "tags": ["编译", "语法树"],
            },
        )
        assert note_response.status_code == 201
        note = note_response.json()
        assert note["chunks"][0]["excerpt"]

        updated = await client.patch(
            f"/api/courses/{course['id']}",
            json={"description": "词法、语法与语义分析"},
        )
        assert updated.status_code == 200
        assert updated.json()["description"] == "词法、语法与语义分析"

        deleted_asset = await client.delete(f"/api/assets/{note['id']}")
        assert deleted_asset.status_code == 204
        assert (await client.get(f"/api/assets/{note['id']}")).status_code == 404

        deleted_course = await client.delete(f"/api/courses/{course['id']}")
        assert deleted_course.status_code == 204
        assert (await client.get(f"/api/courses/{course['id']}")).status_code == 404


@pytest.mark.asyncio
async def test_photo_without_text_stays_findable_but_is_not_learning_evidence(tmp_path, monkeypatch):
    monkeypatch.setattr("app.ingestion._ocr_image", lambda _path: "")
    picture = BytesIO()
    Image.new("RGB", (32, 32), "white").save(picture, format="PNG")

    async with await _client_for(tmp_path) as client:
        course = (await client.post("/api/courses", json={"title": "光学实验"})).json()
        course_url = f"/api/courses/{course['id']}"
        upload = await client.post(
            f"{course_url}/assets",
            files={"file": ("spectrum.png", picture.getvalue(), "image/png")},
            data={"title": "波谱课堂照片"},
        )
        assert upload.status_code == 201
        photo = upload.json()
        assert photo["status"] == "ready_image_only"
        assert photo["knowledgeCount"] == 0
        assert photo["chunks"] == []
        assert (await client.get(f"/api/assets/{photo['id']}/file")).content == picture.getvalue()
        assert (await client.get(course_url)).json()["knowledgeCount"] == 0

        hits = await client.get("/api/knowledge/search", params={"q": "波谱课堂照片"})
        assert [item["assetId"] for item in hits.json()["items"]] == [photo["id"]]
        extracted = await client.get("/api/knowledge/search", params={"courseId": course["id"]})
        assert extracted.json()["items"] == []

        learner = await client.post("/api/learners", json={"name": "光学学习者"})
        generation = await client.post(
            f"/api/learners/{learner.json()['id']}/runs",
            json={"courseId": course["id"], "topic": "波谱"},
        )
        assert generation.status_code == 202
        run_url = f"/api/runs/{generation.json()['id']}"
        assert (await asyncio.wait_for(client.get(f"{run_url}/stream"), timeout=2)).status_code == 200
        run = (await client.get(run_url)).json()
        assert run["status"] == "failed"
        assert run["resources"] == []

        note = await client.post(
            f"{course_url}/notes",
            json={"title": "实验笔记", "content": "光谱仪通过分光测量不同波长的强度。"},
        )
        extracted = await client.get("/api/knowledge/search", params={"courseId": course["id"]})
        assert [item["assetId"] for item in extracted.json()["items"]] == [note.json()["id"]]
        assert (await client.get(course_url)).json()["knowledgeCount"] == 1


@pytest.mark.asyncio
async def test_two_page_blank_pdf_is_not_learning_evidence(tmp_path):
    pdf = BytesIO()
    writer = PdfWriter()
    for _ in range(2):
        writer.add_blank_page(width=200, height=200)
    writer.write(pdf)

    async with await _client_for(tmp_path) as client:
        course = (await client.post("/api/courses", json={"title": "档案整理"})).json()
        course_url = f"/api/courses/{course['id']}"
        upload = await client.post(
            f"{course_url}/assets",
            files={"file": ("blank.pdf", pdf.getvalue(), "application/pdf")},
            data={"title": "两页扫描件"},
        )
        assert upload.status_code == 201
        asset = upload.json()
        assert asset["knowledgeCount"] == 0
        assert asset["chunks"] == []
        assert (await client.get(course_url)).json()["knowledgeCount"] == 0

        evidence = await client.get(
            "/api/knowledge/search", params={"courseId": course["id"]}
        )
        assert evidence.status_code == 200
        assert evidence.json()["items"] == []


@pytest.mark.asyncio
async def test_upload_rejects_unsupported_and_empty_files(tmp_path):
    async with await _client_for(tmp_path) as client:
        course = (
            await client.get("/api/courses")
        ).json()["items"][0]

        unsupported = await client.post(
            f"/api/courses/{course['id']}/assets",
            files={"file": ("video.mp4", b"data", "video/mp4")},
        )
        empty = await client.post(
            f"/api/courses/{course['id']}/assets",
            files={"file": ("empty.md", b"", "text/markdown")},
        )

    assert unsupported.status_code == 422
    assert unsupported.json()["detail"] == "unsupported_file_type"
    assert empty.status_code == 422
    assert empty.json()["detail"] == "empty_file"


@pytest.mark.asyncio
async def test_upload_rejects_file_with_spoofed_image_type(tmp_path):
    async with await _client_for(tmp_path) as client:
        await client.post(
            "/api/auth/register",
            json={
                "name": "上传测试",
                "email": "upload@example.com",
                "password": "EnterprisePass123!",
            },
        )
        course = (await client.get("/api/courses")).json()["items"][0]
        response = await client.post(
            f"/api/courses/{course['id']}/assets",
            files={
                "file": (
                    "fake.png",
                    b"<html><script>alert(1)</script></html>",
                    "image/png",
                )
            },
        )

    assert response.status_code == 422
    assert response.json()["detail"] == "invalid_file_content"
