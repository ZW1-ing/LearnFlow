# Usability and Learning Integrity Implementation Plan

**Goal:** Make the personal knowledge workspace usable on desktop and mobile, and keep learning state and generated content tied to the user's actual materials.

**Architecture:** Retain React, FastAPI and SQLite. Fix the existing request and persistence boundaries; use generated quiz resources for personal assessments, and preserve the original sample-course APIs for compatibility. Replace the oversized workspace presentation with compact operational navigation and data lists.

**Global Constraints**

- Preserve existing accounts, uploads, encrypted connector data and repository history.
- Develop with isolated test data; do not modify the production user's knowledge.
- Every asynchronous account-scoped response must be ignored after its account becomes inactive.
- No unknown subject may silently receive neural-network content or claim a live model produced offline content.
- Keep backend and frontend changes in their assigned files; the root agent owns App, dashboard, theme, integration tests and deployment.
- Use focused failing regressions before behavior fixes, then run the full suite and desktop/mobile browser flows.

## Task 1: Learning Context and Content Integrity

- [x] Persist optional `source_course_id` on generation runs with an additive SQLite migration.
- [x] Expose `GET /api/learners/current` as `{learner, latestRun}`, scoped to the authenticated workspace.
- [x] Accept optional `courseId` and `topic` on path creation/completion and tutoring; validate personal course ownership.
- [x] Build personal paths from that course's real knowledge, keeping stable course-scoped node IDs and using mastery in recommendations.
- [x] Answer personal tutoring questions from scoped source excerpts, with a refusal when evidence is insufficient.
- [x] Accept optional `learnerId` and `runId` when retrieving assessment questions. For a personal run, use its verified quiz resource; grade against the same server-side quiz using `runId`.
- [x] Preserve legacy sample-course requests without context. Reject a run owned by another learner or workspace.
- [x] Fix unknown-topic fallback and generation provenance; cover offline, live and failed-provider cases.
- [x] Run API, repository, resource, knowledge and path regressions plus Ruff.

## Task 2: Frontend Workflow Continuity

- [x] Add optional `sourceCourseId` to workspace state and retain it when restoring older stored state.
- [x] Keep selected source course and topic in workspace state; clear mismatched run state when choosing a different context.
- [x] Resume queued/running resources until a terminal status, cancel abandoned streams, prevent duplicate generation and stale updates.
- [x] Send node topic before navigating to matching resources.
- [x] Forward personal course/topic to path and tutor APIs and current run to assessment APIs.
- [x] Render an actionable assessment empty state when a personal quiz does not exist.
- [x] Notify App after deleting an asset so overview and generation availability refresh together.
- [x] Run focused Vitest regressions and the TypeScript build.

## Task 3: Connector Read Integrity

- [x] Persist private CPI/access metadata through shallow catalog, preview storage and per-course reading without exposing credentials in API responses.
- [x] Propagate incomplete/failed course or chapter reads instead of replacing cached data with an empty success.
- [x] Scope online preview cache to the active connection generation and invalidate eligibility on reconnect/disconnect.
- [x] Preserve ZIP previews and job-linked snapshots.
- [x] Run adapter, store, service and API regressions with mocked upstream responses.

## Task 4: Workspace, Account Lifecycle and Delivery

- [x] Reproduce account A's delayed knowledge response after logging into B, then prevent stale responses and stale learner recovery.
- [x] Restore the server learner/latest run on login, retaining recoverable work across logout.
- [x] Replace the repeated dashboard hero with search, compact statistics, folder rows and recent materials.
- [x] Make dashboard tags open an actual filtered search.
- [x] Use a four-item mobile bottom bar and a labelled menu for the remaining pages, with active-state and close behavior.
- [x] Show the actual backend model mode and truthful resource provenance.
- [x] Verify desktop and mobile layout, long names, keyboard controls, empty states and the full knowledge/learning loop.
- [x] Run backend, frontend, build, lint, dependency and browser checks; independently review the final diff.
- [x] Update README and verification evidence, push the authorized repository and deploy only after backup and all required checks.
