# Logout State Cleanup Implementation Plan

> **For agentic workers:** Use subagent-driven-development for the frontend fix, with independent browser verification and final review in this chat.

**Goal:** Remove personal information from the browser after successful logout and prevent other open tabs or old responses from retaining it.

**Architecture:** Reuse App.clearSession as the central memory reset. Remove only the server-recoverable LearnFlow learner identity cache; preserve workspace selection, local conversation/assessment history and theme/motion preferences, and broadcast a logout signal to other same-origin tabs. Guard asynchronous auth restoration against session changes. Keep server-side learning data and the existing backend cookie revocation contract.

**Tech Stack:** React, TypeScript, Vitest, Playwright, existing FastAPI auth.

## Global Constraints

- Preserve the already dirty working tree, completed UI and connector fixes; source changes remain uncommitted.
- No real credentials, cookies, .env or user databases; use fake API data and isolated temporary test databases.
- Do not delete durable server profiles/resources or change connector persistence/expiry.
- Successful logout and current-session 401 remove private UI/cache. A network/403 logout failure must remain visible and must not claim server revocation succeeded.
- Identity-cache cleanup must tolerate blocked browser storage and retain all local workspace/history plus `learnflow.theme`, `learnflow.dashboard.motion`, and unrelated application keys.
- Ignore old auth/learner responses after logout, including a delayed initial /auth/me response and same-account reauthentication where relevant.

### Task 1: Frontend session teardown

Files: modify `frontend/src/App.tsx`; create a focused `frontend/src/authSession.ts` helper only if useful; create `frontend/tests/logout-state.test.tsx`.

- [x] Add real-App regressions before source edits: successful logout removes cached learner identity and visible user information while preserving local learning history; preferences survive; external logout clears the current tab; delayed /auth/me cannot resurrect login; unavailable storage cannot block logout; actual logout errors remain visible.
- [x] Run `npm test -- --run tests/logout-state.test.tsx` and confirm expected behavior failures.
- [x] Implement known-key learner-identity-cache cleanup, same-origin logout signal handling, and necessary request-generation guards. Keep cookie logout before declaring success.
- [x] Run the targeted tests and report RED/GREEN evidence, exact files and remaining limits.

### Task 2: Integration verification and review

Files: create `frontend/tests/e2e/logout-state.spec.ts`; task reports in `.superpowers/sdd/2026-12-08-logout-state/`.

- [x] Use synthetic routes to drive two real browser tabs sharing a session; logout must hide personal UI in both, remove learner identity caches while preserving local learning history and preferences, and remain logged out after reload.
- [x] Run the full frontend unit suite and `npm run build`; run the new desktop/mobile browser regressions with isolated backend data. Run relevant existing logout/profile-restoration coverage where needed.
- [x] Review only the task delta against saved baseline; fix material issues and run affected verification.
- [x] Record test evidence and explain local completion/deployment limits to the user.
