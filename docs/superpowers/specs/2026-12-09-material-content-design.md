# Learning-platform content recovery design

User explicitly confirmed all three problems: course/file titles without usable content, missing original document/images, and incomplete chapter attachment/video coverage, on the deployed website.

The design keeps the existing materials-first import wizard and original-file persistence. Add a bounded, resumable chapter-attachment read for selected courses rather than silently omitting all chapters or performing an unbounded crawl. Fix deterministic materials pagination/query compatibility defects without dropping identity/redirect checks. Render saved original PDFs and structured DOCX/PPTX content with images/tables; retain original download and safe clickable video/source links. Repair failed/missing-file reimports and improve PPTX table/group text extraction. Do not bypass upstream access restrictions, auto-download full video libraries, or claim unsupported resources were imported.

A read is complete only for its reported scope. Chapter progress is stored per preview/course and connection generation, so timeout/retry/close does not overwrite a new account's data. Real content is downloaded only after the user's import selection. Tests use synthetic provider responses and synthetic documents; production verification uses public health/version metadata, never exports real cookies or document contents.

Deployment creates a new release and retains the old target for rollback. Preserve production environment/keys/data, existing nginx/TLS and auth boundaries; do not run the generic installer that rewrites system configuration.
