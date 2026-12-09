"""Bounded previews of saved originals; never fetch or execute document content."""
from __future__ import annotations

import hashlib
import json
import posixpath
import stat
from io import BytesIO
from pathlib import Path, PurePosixPath
from urllib.parse import unquote, urlsplit
from xml.etree import ElementTree as ET
from zipfile import BadZipFile, ZipFile

from PIL import Image, UnidentifiedImageError

MAX_PACKAGE_BYTES = 50 * 1024 * 1024
MAX_EXPANDED_BYTES = 48 * 1024 * 1024
MAX_MEMBER_BYTES = 12 * 1024 * 1024
MAX_XML_BYTES = 4 * 1024 * 1024
MAX_XML_ELEMENTS = 100_000
MAX_BLOCKS = 4_000
MAX_TEXT_BYTES = 1_000_000
MAX_MEDIA_BYTES = 8 * 1024 * 1024
MAX_TOTAL_MEDIA_BYTES = 16 * 1024 * 1024
MAX_TOTAL_IMAGE_PIXELS = 32_000_000
MAX_RESPONSE_BYTES = 2 * 1024 * 1024
NS = {
    "w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
    "a": "http://schemas.openxmlformats.org/drawingml/2006/main",
    "p": "http://schemas.openxmlformats.org/presentationml/2006/main",
    "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
}
REL = "{http://schemas.openxmlformats.org/package/2006/relationships}Relationship"


class DocumentPreviewError(ValueError):
    pass


def safe_inline_type(path: Path) -> str | None:
    """MIME is determined from an allowlisted extension and verified bytes."""
    try:
        with path.open("rb") as stream:
            header = stream.read(16)
        if path.suffix.lower() == ".pdf" and header.startswith(b"%PDF-"):
            return "application/pdf"
        if path.suffix.lower() in {".png", ".jpg", ".jpeg", ".webp"}:
            with Image.open(path) as image:
                if image.format not in {"PNG", "JPEG", "WEBP"} or image.width * image.height > 16_000_000:
                    return None
                image.verify()
                return {"PNG": "image/png", "JPEG": "image/jpeg", "WEBP": "image/webp"}[image.format]
    except (OSError, ValueError, UnidentifiedImageError, Image.DecompressionBombError):
        pass
    return None


class _OfficePreview:
    def __init__(self, path: Path):
        if path.stat().st_size > MAX_PACKAGE_BYTES:
            raise DocumentPreviewError("preview_too_large")
        self.archive = ZipFile(path)
        self.media: dict[str, tuple[bytes, str]] = {}
        self.media_paths: dict[str, str] = {}
        self.blocks_count = 0
        self.text_bytes = 0
        self.xml_elements = 0
        self.media_bytes = 0
        self.image_pixels = 0
        try:
            entries = self.archive.infolist()
            if len(entries) > 2_000:
                raise DocumentPreviewError("preview_too_large")
            total = 0
            names: set[str] = set()
            for entry in entries:
                name = entry.filename
                parts = PurePosixPath(name).parts
                if (not name or "\\" in name or "\x00" in name or name.startswith("/")
                        or ".." in parts or ":" in name or name in names
                        or stat.S_ISLNK(entry.external_attr >> 16) or entry.flag_bits & 1):
                    raise DocumentPreviewError("unsafe_document")
                names.add(name)
                lowered = name.lower()
                if any(token in lowered for token in ("vbaproject", "/activex/", "/embeddings/")) or lowered.endswith((".html", ".htm", ".js")):
                    raise DocumentPreviewError("unsafe_document")
                total += entry.file_size
                if (entry.file_size > MAX_MEMBER_BYTES or total > MAX_EXPANDED_BYTES
                        or entry.file_size > max(entry.compress_size, 1) * 100):
                    raise DocumentPreviewError("preview_too_large")
            # Reject external relationships in any package part, not just displayed parts.
            for name in names:
                if name.endswith(".rels"):
                    self._relationships(name)
        except Exception:
            self.archive.close()
            raise

    def close(self):
        self.archive.close()

    def xml(self, name: str):
        data = self.archive.read(name)
        if len(data) > MAX_XML_BYTES:
            raise DocumentPreviewError("preview_too_large")
        if b"\x00" in data or b"<!DOCTYPE" in data.upper() or b"<!ENTITY" in data.upper():
            raise DocumentPreviewError("unsafe_document")
        depth = 0
        root = None
        # DTD/entities and non-UTF-compatible XML are rejected above; bytes,
        # nesting and element counts are bounded without an added XML dependency.
        for event, element in ET.iterparse(BytesIO(data), events=("start", "end")):  # noqa: S314
            if event == "start":
                depth += 1
                self.xml_elements += 1
                if depth > 80 or self.xml_elements > MAX_XML_ELEMENTS:
                    raise DocumentPreviewError("preview_too_large")
                if root is None:
                    root = element
            else:
                depth -= 1
        return root

    def _relationships(self, name: str):
        result = {}
        for relationship in self.xml(name).iter(REL):
            target = relationship.get("Target", "")
            relation_type = relationship.get("Type", "").casefold()
            external = relationship.get("TargetMode", "").casefold() == "external"
            # Ordinary hyperlinks remain inert because previews never render
            # relationship links. External images, media, OLE and active parts
            # must never become fetch or execution targets.
            if external and relation_type.endswith("/hyperlink"):
                continue
            if external or urlsplit(target).scheme or target.startswith("//"):
                raise DocumentPreviewError("unsafe_document")
            result[relationship.get("Id")] = target
        return result

    def relationships(self, source: str):
        relpath = posixpath.join(posixpath.dirname(source), "_rels", posixpath.basename(source) + ".rels")
        return self._relationships(relpath) if relpath in self.archive.namelist() else {}

    def resolve(self, source: str, target: str):
        target = unquote(target)
        if "\\" in target or "\x00" in target or ":" in target or target.startswith("/"):
            raise DocumentPreviewError("unsafe_document")
        resolved = posixpath.normpath(posixpath.join(posixpath.dirname(source), target))
        if resolved.startswith("../") or resolved not in self.archive.namelist():
            raise DocumentPreviewError("invalid_document")
        return resolved

    def block(self, result, item):
        self.blocks_count += 1
        self.text_bytes += len(json.dumps(item, ensure_ascii=False).encode())
        if self.blocks_count > MAX_BLOCKS or self.text_bytes > MAX_TEXT_BYTES:
            raise DocumentPreviewError("preview_too_large")
        result.append(item)

    def image(self, source, target):
        path = self.resolve(source, target)
        if path not in self.media_paths:
            if len(self.media_paths) >= 100:
                raise DocumentPreviewError("preview_too_large")
            data = self.archive.read(path)
            if len(data) > MAX_MEDIA_BYTES:
                raise DocumentPreviewError("preview_too_large")
            with Image.open(BytesIO(data)) as image:
                if image.format not in {"PNG", "JPEG", "WEBP"}:
                    raise DocumentPreviewError("unsafe_document")
                self.image_pixels += image.width * image.height
                if (image.width * image.height > 16_000_000 or max(image.size) > 8_192
                        or self.image_pixels > MAX_TOTAL_IMAGE_PIXELS):
                    raise DocumentPreviewError("preview_too_large")
                # Decode and re-encode to remove active/polyglot data and original metadata.
                image.load()
                output = BytesIO()
                if image.format == "JPEG":
                    image.convert("RGB").save(output, "JPEG")
                    mime = "image/jpeg"
                else:
                    image.convert("RGBA").save(output, "PNG")
                    mime = "image/png"
            encoded = output.getvalue()
            self.media_bytes += len(encoded)
            if len(encoded) > MAX_MEDIA_BYTES or self.media_bytes > MAX_TOTAL_MEDIA_BYTES:
                raise DocumentPreviewError("preview_too_large")
            media_id = hashlib.sha256(path.encode()).hexdigest()[:24]
            self.media_paths[path] = media_id
            self.media[media_id] = (encoded, mime)
        return {"type": "image", "mediaId": self.media_paths[path], "alt": "文档中的图片"}

    def images(self, element, source, relationships, blocks):
        for drawing in element.iter(f"{{{NS['a']}}}blip"):
            relation = drawing.get(f"{{{NS['r']}}}embed")
            if drawing.get(f"{{{NS['r']}}}link"):
                raise DocumentPreviewError("unsafe_document")
            if not relation or relation not in relationships:
                raise DocumentPreviewError("invalid_document")
            self.block(blocks, self.image(source, relationships[relation]))

    @staticmethod
    def text(element, prefix):
        namespace = f"{{{NS[prefix]}}}"
        parts = []
        for node in element.iter():
            if node.tag == namespace + "p" and parts:
                parts.append("\n")
            elif node.tag == namespace + "t":
                parts.append(node.text or "")
            elif node.tag in {namespace + "br", namespace + "cr"}:
                parts.append("\n")
            elif node.tag == namespace + "tab":
                parts.append("\t")
        return "".join(parts).strip()

    def docx(self):
        source = "word/document.xml"
        root = self.xml(source)
        relationships = self.relationships(source)
        body = root.find("w:body", NS)
        if body is None:
            raise DocumentPreviewError("invalid_document")
        blocks = []

        def visit(element):
            if element.tag == f"{{{NS['w']}}}p":
                text = self.text(element, "w")
                if text:
                    self.block(blocks, {"type": "paragraph", "text": text})
                self.images(element, source, relationships, blocks)
            elif element.tag == f"{{{NS['w']}}}tbl":
                rows = [[self.text(cell, "w") for cell in row.findall("w:tc", NS)] for row in element.findall("w:tr", NS)]
                self.block(blocks, {"type": "table", "rows": rows})
                self.images(element, source, relationships, blocks)
            else:
                for child in element:
                    visit(child)
        visit(body)
        return [{"title": "文档", "blocks": blocks}]

    def pptx(self):
        presentation = self.xml("ppt/presentation.xml")
        slides = presentation.find("p:sldIdLst", NS)
        if slides is None:
            return []
        if len(slides) > 200:
            raise DocumentPreviewError("preview_too_large")
        relationships = self.relationships("ppt/presentation.xml")
        pages = []
        for index, slide in enumerate(slides):
            relation = slide.get(f"{{{NS['r']}}}id")
            source = self.resolve("ppt/presentation.xml", relationships.get(relation, ""))
            root = self.xml(source)
            media_relationships = self.relationships(source)
            blocks = []
            tree = root.find("p:cSld/p:spTree", NS)
            if tree is None:
                raise DocumentPreviewError("invalid_document")

            def visit(element, blocks=blocks, source=source, media_relationships=media_relationships):
                if element.tag == f"{{{NS['p']}}}grpSp":
                    for child in element:
                        visit(child)
                elif element.tag == f"{{{NS['p']}}}sp":
                    for paragraph in element.findall("p:txBody/a:p", NS):
                        text = self.text(paragraph, "a")
                        if text:
                            self.block(blocks, {"type": "paragraph", "text": text})
                elif element.tag == f"{{{NS['p']}}}graphicFrame":
                    for table in element.findall(".//a:tbl", NS):
                        rows = [[self.text(cell, "a") for cell in row.findall("a:tc", NS)] for row in table.findall("a:tr", NS)]
                        self.block(blocks, {"type": "table", "rows": rows})
                elif element.tag == f"{{{NS['p']}}}pic":
                    self.images(element, source, media_relationships, blocks)
            for shape in tree:
                visit(shape)
            pages.append({"title": f"第 {index + 1} 页", "blocks": blocks})
        return pages


def build_document_preview(path: Path) -> tuple[dict, dict[str, tuple[bytes, str]]]:
    suffix = path.suffix.lower()
    if suffix == ".pdf":
        if safe_inline_type(path) != "application/pdf":
            raise DocumentPreviewError("invalid_document")
        return {"kind": "pdf", "pages": []}, {}
    if suffix not in {".docx", ".pptx"}:
        raise DocumentPreviewError("preview_unsupported")
    package = None
    try:
        package = _OfficePreview(path)
        pages = package.docx() if suffix == ".docx" else package.pptx()
        payload = {"kind": suffix[1:], "pages": pages}
        if len(json.dumps(payload, ensure_ascii=False).encode()) > MAX_RESPONSE_BYTES:
            raise DocumentPreviewError("preview_too_large")
        return payload, package.media
    except DocumentPreviewError:
        raise
    except (BadZipFile, ET.ParseError, KeyError, ValueError, OSError, UnidentifiedImageError, Image.DecompressionBombError) as exc:
        raise DocumentPreviewError("invalid_document") from exc
    finally:
        if package:
            package.close()
