from __future__ import annotations

from pathlib import Path
from uuid import uuid4

from fastapi import APIRouter, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse, Response

from .ingestion import MAX_UPLOAD_BYTES, TextExtraction, extract_text, validate_upload
from .knowledge_domain import (
    AssetDetail,
    Course,
    CourseCreate,
    CourseUpdate,
    KnowledgeAsset,
    KnowledgeOverview,
    KnowledgeSearchResponse,
    NoteCreate,
)
from .knowledge_store import KnowledgeStore


IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp"}


def _split_tags(value: str) -> list[str]:
    return [
        item.strip()
        for item in value.replace("，", ",").split(",")
        if item.strip()
    ]


async def _save_upload(upload: UploadFile, destination: Path) -> int:
    size = 0
    destination.parent.mkdir(parents=True, exist_ok=True)
    with destination.open("wb") as stream:
        while chunk := await upload.read(64 * 1024):
            size += len(chunk)
            if size > MAX_UPLOAD_BYTES:
                stream.close()
                destination.unlink(missing_ok=True)
                raise ValueError("file_too_large")
            stream.write(chunk)
    return size


def build_knowledge_router(store: KnowledgeStore) -> APIRouter:
    router = APIRouter(prefix="/api")

    def asset_detail(asset_id: str) -> AssetDetail:
        detail = store.get_asset(asset_id)
        if detail is None:
            raise HTTPException(status_code=404, detail="asset_not_found")
        return detail

    @router.get("/knowledge/overview", response_model=KnowledgeOverview)
    def knowledge_overview() -> KnowledgeOverview:
        return store.overview()

    @router.get("/knowledge/search", response_model=KnowledgeSearchResponse)
    def search_knowledge(
        q: str = "",
        tag: str = "",
        course_id: str = Query("", alias="courseId"),
    ) -> KnowledgeSearchResponse:
        return store.search(q, tag, course_id)

    @router.get("/courses", response_model=dict)
    def list_courses() -> dict:
        return {"items": store.list_courses()}

    @router.post("/courses", response_model=Course, status_code=201)
    def create_course(request: CourseCreate) -> Course:
        return store.create_course(request)

    @router.get("/courses/{course_id}", response_model=Course)
    def get_course(course_id: str) -> Course:
        course = store.get_course(course_id)
        if course is None:
            raise HTTPException(status_code=404, detail="course_not_found")
        return course

    @router.patch("/courses/{course_id}", response_model=Course)
    def update_course(course_id: str, request: CourseUpdate) -> Course:
        try:
            return store.update_course(course_id, request)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail="course_not_found") from exc

    @router.delete("/courses/{course_id}", status_code=204)
    def delete_course(course_id: str) -> Response:
        try:
            store.delete_course(course_id)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail="course_not_found") from exc
        return Response(status_code=204)

    @router.get("/courses/{course_id}/assets", response_model=dict)
    def list_assets(course_id: str) -> dict:
        try:
            return {"items": store.list_assets(course_id)}
        except KeyError as exc:
            raise HTTPException(status_code=404, detail="course_not_found") from exc

    @router.post(
        "/courses/{course_id}/assets",
        response_model=AssetDetail,
        status_code=201,
    )
    async def upload_asset(
        course_id: str,
        file: UploadFile = File(...),
        title: str = Form(""),
        tags: str = Form(""),
    ) -> AssetDetail:
        if store.get_course(course_id) is None:
            raise HTTPException(status_code=404, detail="course_not_found")

        original_name = Path(file.filename or "upload").name
        try:
            suffix = validate_upload(original_name, 1)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

        temporary = (
            store.upload_dir
            / course_id
            / f"{uuid4().hex}{suffix}"
        )
        try:
            size = await _save_upload(file, temporary)
            validate_upload(original_name, size)
        except ValueError as exc:
            temporary.unlink(missing_ok=True)
            raise HTTPException(status_code=422, detail=str(exc)) from exc

        try:
            extraction = extract_text(temporary, file.content_type)
        except Exception as exc:
            extraction = TextExtraction(
                text="",
                status="failed",
                error=f"extract_failed: {exc}",
            )

        try:
            created = store.create_asset(
                course_id=course_id,
                kind="image" if suffix in IMAGE_EXTENSIONS else "file",
                title=title.strip() or Path(original_name).stem,
                original_name=original_name,
                mime_type=file.content_type,
                file_relpath=str(temporary.relative_to(store.upload_dir)),
                extraction=extraction,
                tags=_split_tags(tags),
            )
            return asset_detail(created.id)
        except Exception:
            temporary.unlink(missing_ok=True)
            raise

    @router.post(
        "/courses/{course_id}/notes",
        response_model=AssetDetail,
        status_code=201,
    )
    def create_note(course_id: str, request: NoteCreate) -> AssetDetail:
        try:
            created = store.create_note(course_id, request)
            return asset_detail(created.id)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail="course_not_found") from exc

    @router.get("/assets/{asset_id}", response_model=AssetDetail)
    def get_asset(asset_id: str) -> AssetDetail:
        asset = store.get_asset(asset_id)
        if asset is None:
            raise HTTPException(status_code=404, detail="asset_not_found")
        return asset

    @router.get("/assets/{asset_id}/file")
    def get_asset_file(asset_id: str) -> FileResponse:
        record = store.asset_file(asset_id)
        if record is None:
            raise HTTPException(status_code=404, detail="file_not_found")
        path, media_type, original_name = record
        return FileResponse(
            path=path,
            media_type=media_type,
            filename=original_name,
        )

    @router.delete("/assets/{asset_id}", status_code=204)
    def delete_asset(asset_id: str) -> Response:
        try:
            store.delete_asset(asset_id)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail="asset_not_found") from exc
        return Response(status_code=204)

    return router
