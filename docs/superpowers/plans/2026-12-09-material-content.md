# Material Content Recovery Implementation Plan

> **For agentic workers:** Use subagent-driven-development with disjoint file ownership and test-first fixes; root owns integration and production rollout.

**Goal:** Restore complete, usable learning-material content and improve the existing online import path.

**Architecture:** Materials reads remain bounded. A new chapter batch API merges chapter attachments into the existing preview with persisted progress. Saved originals drive rich previews, while extraction remains a separate text/search representation. Repairing reimports is allowed to recover missing or previously failed local content.

**Tech Stack:** Existing Python/FastAPI/SQLite/React/TypeScript, python-pptx/python-docx/pypdf/Pillow, pytest/Vitest/Playwright. No external document conversion service.

## Constraints

- Preserve existing dirty UI/auth changes. No commits, resets, real credential exports, third-party upload/conversion, or arbitrary upstream URLs.
- Keep per-workspace/user/provider/generation isolation, cookie encryption, upstream access controls, file/response/ZIP budgets and explicit selection before import.
- Keep current server data/environment/key and nginx/TLS configuration during rollout. Retain previous release and backup before switch.
- Existing video behavior stays as authorized source links, not background bulk video download.
- An unsupported preview format retains original download and an explicit fallback, never an empty success view.

### Task 1: Adapter completeness (adapter owner)

Files: chaoxing_adapter.py, chaoxing_materials.py, adapter/material tests.

- [ ] RED/GREEN deterministic pagination whitespace and case-insensitive query navigation without duplicate scope parameters; retain true malformed/truncated/scope-mismatch rejection.
- [ ] Add `ChapterAttachmentBatch` dataclass: `documents`, `video_links`, `chapters_read` (absolute offset after batch), `chapters_total`, `next_offset` (int or None).
- [ ] Add `chapter_materials(cookies, *, course_id, class_id, cpi, title='', teacher='', offset=0, max_chapters=5) -> ChapterAttachmentBatch`. Read authorized course chapter list and at most five chapters; use existing bounded/allowlisted requests. Never silently truncate; return next_offset while more remain. Empty chapter list is a valid completed result. Preserve normal materials-only method.
- [ ] Run focused adapter/material/integrity tests and record exact evidence.

### Task 2: Import and extraction recovery (ingestion owner)

Files: ingestion.py, knowledge_store.py, learning_worker.py and relevant backend tests.

- [ ] RED/GREEN PPTX table and group text extraction, same-checksum retry after parsing failure, and same-checksum repair of a missing original file.
- [ ] A genuinely failed extraction must not be reported as an entirely successful file import. Preserve the saved original and allow repair; do not delete healthy assets/chunks on a failed replacement.
- [ ] Keep image-only originals available and make missing text explicit instead of inventing body content. Avoid new public status values; document preview will handle image/scan content.
- [ ] Run relevant store/worker/ingestion tests and record evidence.

### Task 3: Original-content previews (document owner)

Files: new document-preview backend module, knowledge_api.py, new frontend preview component/client, AssetDetailPage.tsx and its CSS/tests. Do not edit shared api.ts/types.ts.

- [ ] RED/GREEN authenticated PDF inline source view, DOCX/PPTX structured text/table/image previews and readable safe note/video links.
- [ ] Use nested routes `/api/assets/{asset_id}/file/preview` and `/api/assets/{asset_id}/file/preview/media/{media_id}` for metadata/media; each lookup must authorize the workspace with `asset_file`. `GET .../file?inline=true` may inline only safe PDF/image types; existing download default unchanged.
- [ ] Reject unsafe/oversized/untrusted ZIP paths and validate media; never execute upstream HTML or fetch external image URLs. Originals remain downloadable when preview is unavailable. Handle missing raw file with a visible explanation.
- [ ] Component derives nested URLs from existing assetFileUrl; abort stale fetches. Do not add dependencies or public external viewers.

### Task 4: Preview integration and UI (root)

Files: learning_domain.py, learning_store.py, learning_service.py, learning_api.py, frontend api.ts/types.ts/LearningConnectorDialog.tsx and tests.

- [ ] Add optional per-course chapter progress (`chaptersRead`, `chaptersTotal`, `chaptersNextOffset`) and file source (`materials` or `chapter`, default materials), persist by tenant/preview/course/generation. Existing materials/ZIP callers remain compatible.
- [ ] Add POST `/chaoxing/previews/{preview_id}/courses/{course_id}/chapters`: server chooses offset from stored state, calls chapter_materials, merges attachments/videos without duplicate IDs, persists progress; completed repeats are idempotent. Failure retains last successful batch. Existing materials reads preserve chapter attachments.
- [ ] Add selected-course chapter read/continue action and progress. Do not force partial/failed reads to contentsLoaded=true, hang the queue indefinitely or hammer every course on global provider failure. Preserve per-dialog and refresh guards.
- [ ] Test interrupted/resumed reads, empty chapters, generation races, blocked/malformed responses, and import of chapter files.

### Task 5: Review, verify and release (root)

- [ ] Full backend/frontend checks, build, real-browser desktop/mobile material/preview/identity regressions against isolated synthetic data.
- [ ] Independent review of precise task delta, address material findings.
- [ ] Stage production release, back up persistent database via online backup, verify readiness, switch atomically and check public assets/health. Roll back on failed checks; leave keys/config/data intact.
- [ ] Report actual delivered scope and real-account verification limits; do not claim all upstream course content is readable without testing it.
