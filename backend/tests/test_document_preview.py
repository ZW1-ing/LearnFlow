import re
from io import BytesIO
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile

import httpx
import pytest
from docx import Document
from PIL import Image
from pptx import Presentation
from pptx.util import Inches
from pypdf import PdfWriter

from app.ingestion import TextExtraction
from app.main import create_app


def picture():
    stream = BytesIO()
    Image.new("RGB", (24, 16), "blue").save(stream, "PNG")
    return stream.getvalue()


def office_file(kind):
    stream = BytesIO()
    if kind == "docx":
        doc = Document()
        doc.add_paragraph("正文里的插图与表格")
        doc.add_picture(BytesIO(picture()))
        table = doc.add_table(rows=1, cols=2)
        table.cell(0, 0).text = "名称"
        table.cell(0, 1).text = "数值"
        doc.save(stream)
    else:
        doc = Presentation()
        slide = doc.slides.add_slide(doc.slide_layouts[6])
        slide.shapes.add_textbox(0, 0, Inches(4), Inches(1)).text = "正文里的插图与表格"
        slide.shapes.add_picture(BytesIO(picture()), 0, Inches(1))
        table = slide.shapes.add_table(1, 2, 0, Inches(2), Inches(4), Inches(1)).table
        table.cell(0, 0).text = "名称"
        table.cell(0, 1).text = "数值"
        group = slide.shapes.add_group_shape()
        group.shapes.add_textbox(0, 0, Inches(2), Inches(1)).text = "组合图形中的文字"
        doc.save(stream)
    return stream.getvalue()


@pytest.fixture
async def preview_context(tmp_path):
    app = create_app(data_dir=tmp_path)
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        registration = await client.post("/api/auth/register", json={
            "name": "Preview", "email": "preview@example.com", "password": "PreviewPass123!",
        })
        assert registration.status_code == 201
        workspace = registration.json()["workspace"]["id"]
        course = (await client.post("/api/courses", json={"title": "原件预览"})).json()
        store = app.state.knowledge_store

        def saved(content, suffix, mime_type=None):
            relative = Path(workspace) / f"preview-{len(list(store.upload_dir.rglob('*')))}{suffix}"
            path = store.upload_dir / relative
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(content)
            asset = store.create_asset(
                course_id=course["id"], workspace_id=workspace, kind="file", title="课件",
                original_name=f"课件{suffix}", mime_type=mime_type,
                file_relpath=str(relative), extraction=TextExtraction(text="提取文字", status="ready"), tags=[],
            )
            return asset.id, path

        yield client, transport, saved


@pytest.mark.asyncio
async def test_pdf_inline_is_opt_in_and_original_download_is_preserved(preview_context):
    client, _, saved = preview_context
    stream = BytesIO()
    writer = PdfWriter()
    writer.add_blank_page(width=200, height=300)
    writer.write(stream)
    asset_id, _ = saved(stream.getvalue(), ".pdf", "application/pdf")
    base = f"/api/assets/{asset_id}/file"
    original = await client.get(base)
    inline = await client.get(base, params={"inline": "true"})
    assert original.headers["content-disposition"].startswith("attachment")
    assert inline.headers["content-disposition"].startswith("inline")
    assert inline.headers["content-type"] == "application/pdf"
    assert inline.headers["x-content-type-options"] == "nosniff"
    assert inline.content == original.content
    assert (await client.get(base + "/preview")).json() == {"kind": "pdf", "pages": []}


@pytest.mark.asyncio
@pytest.mark.parametrize("kind", ["docx", "pptx"])
async def test_office_preview_preserves_text_tables_and_local_images(preview_context, kind):
    client, _, saved = preview_context
    asset_id, _ = saved(office_file(kind), f".{kind}")
    base = f"/api/assets/{asset_id}/file"
    response = await client.get(base + "/preview")
    assert response.status_code == 200, response.text
    payload = response.json()
    assert payload["kind"] == kind
    assert response.headers.get("cache-control") == "private, no-store"
    blocks = payload["pages"][0]["blocks"]
    assert {"type": "paragraph", "text": "正文里的插图与表格"} in blocks
    assert {"type": "table", "rows": [["名称", "数值"]]} in blocks
    if kind == "pptx":
        assert {"type": "paragraph", "text": "组合图形中的文字"} in blocks
    image = next(block for block in blocks if block["type"] == "image")
    assert "/" not in image["mediaId"] and ".." not in image["mediaId"]
    media = await client.get(base + "/preview/media/" + image["mediaId"])
    assert media.status_code == 200
    assert media.headers["content-type"] == "image/png"
    assert Image.open(BytesIO(media.content)).size == (24, 16)
    assert media.headers["x-content-type-options"] == "nosniff"
    # Office binaries never become active inline documents.
    assert (await client.get(base, params={"inline": "true"})).headers["content-disposition"].startswith("attachment")


@pytest.mark.asyncio
async def test_preview_metadata_and_media_are_authenticated_and_tenant_scoped(preview_context):
    client, transport, saved = preview_context
    asset_id, path = saved(office_file("docx"), ".docx")
    base = f"/api/assets/{asset_id}/file/preview"
    payload = (await client.get(base)).json()
    media_id = next(block["mediaId"] for block in payload["pages"][0]["blocks"] if block["type"] == "image")
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as other:
        for url in [base, base + "/media/" + media_id]:
            assert (await other.get(url)).status_code == 401
        await other.post("/api/auth/register", json={"name": "Other", "email": "other@example.com", "password": "PreviewPass123!"})
        for url in [base, base + "/media/" + media_id]:
            assert (await other.get(url)).status_code == 404
    assert (await client.get(base + "/media/not-a-media-id")).status_code == 404
    path.unlink()
    assert (await client.get(base)).status_code == 404
    assert (await client.get(base + "/media/" + media_id)).status_code == 404


def mutate_zip(content, addition=None, replacement=None):
    output = BytesIO()
    with ZipFile(BytesIO(content)) as original, ZipFile(output, "w", ZIP_DEFLATED) as modified:
        for name in original.namelist():
            modified.writestr(name, replacement.get(name, original.read(name)) if replacement else original.read(name))
        if addition:
            for name, data in addition.items():
                modified.writestr(name, data)
    return output.getvalue()


@pytest.mark.asyncio
@pytest.mark.parametrize("mode", ["traversal", "bomb", "external", "doctype", "fake-image"])
async def test_unsafe_office_preview_is_rejected_without_losing_download(preview_context, mode):
    client, _, saved = preview_context
    source = office_file("docx")
    if mode == "traversal":
        source = mutate_zip(source, addition={"../outside.xml": b"unsafe"})
    elif mode == "bomb":
        source = mutate_zip(source, addition={"word/huge.xml": b"a" * (2 * 1024 * 1024)})
    elif mode == "external":
        with ZipFile(BytesIO(source)) as package:
            relationships = package.read("word/_rels/document.xml.rels").replace(b'</Relationships>', b'<Relationship Id="remote" Type="image" Target="https://evil.example/pixel" TargetMode="External"/></Relationships>')
        source = mutate_zip(source, replacement={"word/_rels/document.xml.rels": relationships})
    elif mode == "doctype":
        source = mutate_zip(source, replacement={"word/document.xml": b'<!DOCTYPE x [<!ENTITY example "bad">]><x>&example;</x>'})
    else:
        source = mutate_zip(source, replacement={"word/media/image1.png": b'<html><script>alert(1)</script></html>'})
    asset_id, _ = saved(source, ".docx")
    base = f"/api/assets/{asset_id}/file"
    response = await client.get(base + "/preview")
    assert response.status_code == 422
    assert response.json()["detail"] in {"unsafe_document", "preview_too_large", "invalid_document"}
    assert (await client.get(base)).content == source


@pytest.mark.asyncio
async def test_unsupported_or_disguised_active_content_never_gets_inline_preview(preview_context):
    client, _, saved = preview_context
    asset_id, _ = saved(b'<html><script>alert(1)</script></html>', ".pdf", "application/pdf")
    base = f"/api/assets/{asset_id}/file"
    assert (await client.get(base + "/preview")).status_code == 422
    assert (await client.get(base, params={"inline": "true"})).headers["content-disposition"].startswith("attachment")
    text_id, _ = saved(b"hello", ".txt", "text/plain")
    assert (await client.get(f"/api/assets/{text_id}/file/preview")).status_code == 422


@pytest.mark.asyncio
async def test_docx_preview_keeps_paragraph_breaks_inside_table_cells(preview_context):
    client, _, saved = preview_context
    document = Document()
    table = document.add_table(rows=1, cols=1)
    table.cell(0, 0).text = "第一行"
    table.cell(0, 0).add_paragraph("第二行")
    stream = BytesIO()
    document.save(stream)
    asset_id, _ = saved(stream.getvalue(), ".docx")
    response = await client.get(f"/api/assets/{asset_id}/file/preview")
    assert response.status_code == 200
    assert response.json()["pages"][0]["blocks"] == [{"type": "table", "rows": [["第一行\n第二行"]]}]


@pytest.mark.asyncio
async def test_docx_preview_allows_ordinary_external_hyperlink_relationships(preview_context):
    client, _, saved = preview_context
    source = office_file("docx")
    with ZipFile(BytesIO(source)) as package:
        relationships = package.read("word/_rels/document.xml.rels").replace(
            b"</Relationships>",
            b'<Relationship Id="hyperlink" '
            b'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" '
            b'Target="https://example.com/reference" TargetMode="External"/></Relationships>',
        )
    source = mutate_zip(
        source,
        replacement={"word/_rels/document.xml.rels": relationships},
    )
    asset_id, _ = saved(source, ".docx")
    response = await client.get(f"/api/assets/{asset_id}/file/preview")
    assert response.status_code == 200, response.text
    assert {"type": "paragraph", "text": "正文里的插图与表格"} in response.json()["pages"][0]["blocks"]


@pytest.mark.asyncio
async def test_broken_embedded_image_is_an_explicit_preview_failure(preview_context):
    client, _, saved = preview_context
    source = office_file("docx")
    with ZipFile(BytesIO(source)) as package:
        relationships = package.read("word/_rels/document.xml.rels")
        relationships = re.sub(rb'<Relationship[^>]*Target="media/image1.png"[^>]*/>', b'', relationships)
    source = mutate_zip(source, replacement={"word/_rels/document.xml.rels": relationships})
    asset_id, _ = saved(source, ".docx")
    response = await client.get(f"/api/assets/{asset_id}/file/preview")
    assert response.status_code == 422
    assert response.json()["detail"] == "invalid_document"


@pytest.mark.asyncio
async def test_preview_block_budget_rejects_documents_instead_of_silently_truncating(preview_context):
    client, _, saved = preview_context
    source = office_file("docx")
    output = BytesIO()
    document = b'<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' + b'<w:p><w:r><w:t>p</w:t></w:r></w:p>' * 4_001 + b'</w:body></w:document>'
    with ZipFile(BytesIO(source)) as original, ZipFile(output, "w", ZIP_STORED) as package:
        for name in original.namelist():
            package.writestr(name, document if name == "word/document.xml" else original.read(name))
    asset_id, _ = saved(output.getvalue(), ".docx")
    response = await client.get(f"/api/assets/{asset_id}/file/preview")
    assert response.status_code == 422
    assert response.json()["detail"] == "preview_too_large"


@pytest.mark.asyncio
async def test_total_picture_pixel_budget_limits_many_individually_valid_images(preview_context, monkeypatch):
    client, _, saved = preview_context
    monkeypatch.setattr("app.document_preview.MAX_TOTAL_IMAGE_PIXELS", 500, raising=False)
    document = Document()
    document.add_picture(BytesIO(picture()))  # 24 * 16 = 384 pixels
    second = BytesIO()
    Image.new("RGB", (24, 16), "red").save(second, "PNG")
    document.add_picture(second)
    content = BytesIO()
    document.save(content)
    asset_id, _ = saved(content.getvalue(), ".docx")
    response = await client.get(f"/api/assets/{asset_id}/file/preview")
    assert response.status_code == 422
    assert response.json()["detail"] == "preview_too_large"
