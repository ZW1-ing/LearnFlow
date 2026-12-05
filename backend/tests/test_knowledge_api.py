import asyncio
from io import BytesIO

import httpx
import pytest
from PIL import Image
from pypdf import PdfWriter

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
