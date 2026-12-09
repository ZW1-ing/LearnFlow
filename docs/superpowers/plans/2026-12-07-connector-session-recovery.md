# Learning Connector Session Recovery Implementation Plan

> **For agentic workers:** Use subagent-driven-development for independent backend and frontend corrections; execute this bug fix in the current chat.

**Goal:** Preserve a freshly scanned learning-platform connection and recover the UI when a completed QR ticket is no longer available.

**Architecture:** Keep encrypted SQLite persistence and existing ownership boundaries. Bind any destructive expiry update to the exact connection generation read, and avoid deleting encrypted credentials on a missing/wrong decryption key. Reconcile one-time-ticket errors against the durable connection status before presenting another QR login.

**Tech Stack:** Python, SQLite, FastAPI, React, Vitest, pytest and Playwright.

## Global Constraints

- Preserve all prior user changes and the completed UI refinements.
- No real cookies, keys, account secrets or QR contents may be printed or sent to another service. Tests use synthetic data and temporary databases.
- Keep workspace/user/provider ownership checks, connection-generation isolation, explicit disconnect revocation and the existing 24-hour session boundary.
- Never report connected unless the server connection is actually connected. Pending/confirming QR state is not authenticated.
- A failed connection-status request must not be interpreted as proof of disconnection or silently start a new QR login.
- Frontend recovery must not allow a stale request to update a closed/reopened dialog or supersede a refreshed ticket.
- No dependency or deployment change; source changes remain uncommitted.

### Task 1: Make durable connection reads non-destructive to a newer session

**Files:** `backend/app/learning_store.py`, `backend/tests/test_learning_store.py`.

- [x] Add deterministic regressions for a stale expired read racing a newly saved connection, including separate store instances sharing a database.
- [x] Add regressions proving a missing/wrong key probe does not destroy a recoverable connection; retain actual expired/revoked behavior and tenant boundaries.
- [x] Run regressions RED, implement a generation-aware expiry update and current-state recovery; avoid destructive credential updates for decryption/configuration errors.
- [x] Run the full store tests and record exact commands/results plus the scoped diff for review.

### Task 2: Recover UI from consumed QR tickets

**Files:** `frontend/src/components/LearningConnectorDialog.tsx`, `frontend/tests/connector-resilience.test.tsx`.

- [x] Add regressions for a lost successful poll response followed by login_not_found while durable status is connected; and refresh racing a successfully consumed ticket.
- [x] Add focused cases for disconnected status, failed status verification, and closing/reopening while recovery is in flight.
- [x] Run regressions RED; on terminal missing/expired ticket errors, check durable connection status and restore connected when valid. Preserve the disconnected branch only when confirmed.
- [x] Keep polling/dialog-generation guards and existing QR refresh semantics; run connector component regressions and report exact evidence.

### Task 3: Do not mark an additional-verification response as connected

**Files:** `backend/app/chaoxing_adapter.py`, `backend/tests/test_chaoxing_adapter.py`.

- [x] Add RED regressions for an upstream response containing both status=true and an additional-verification flag; ordinary completed logins remain connected.
- [x] Give additional verification precedence over connected, expose no provisional cookies as a completed session, and preserve existing cancelled/expired/pending behavior.
- [x] Run the adapter tests and record the public official login-page logic used as protocol evidence, without any private session data.

### Task 4: Integrate and verify

**Files:** Add `frontend/tests/e2e/connector-session-recovery.spec.ts`; scoped reports/diffs in `.superpowers/sdd/2026-12-07-connector-session-recovery/`; implementation changes remain confined to Tasks 1–3.

- [x] Run connector store/service/API/adapter/read-integrity suites and frontend connector suites, then the front-end build.
- [x] Run focused real-browser connector wizard workflows against an isolated temporary backend.
- [x] Get an independent review of the precise diff relative to this task's starting state, fix material findings and verify ownership and session boundaries.
- [x] Record results and explain the confirmed failure paths, the source fix, and the limitation that automated regression data does not verify the user's real learning-platform account.
