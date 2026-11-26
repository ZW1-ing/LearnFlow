# Restore Original Appearance Implementation Plan

> **For agentic workers:** Use the existing checkout and execute this small appearance restoration inline. User authorization covers restoring the previous UI while preserving all other behavior.

**Goal:** Restore the original cream, navy and orange appearance without reverting functional fixes.

**Architecture:** Keep the unchanged original `frontend/src/styles.css` as the visual source. Reduce `frontend/src/workspace.css` to styles needed by newer controls, responsive navigation, readable long content and feedback. Retain all React state, callbacks, API code and backend files.

**Tech Stack:** React, CSS, TypeScript, Vitest and Playwright.

## Global Constraints

- Preserve photo previews, downloads, fixed return controls and source/search state.
- Preserve the four-entry mobile navigation and More dialog at the existing 900px breakpoint.
- Preserve current search, account, generation, learning and connector behavior.
- Do not modify backend code, dependencies, configuration or user data.
- Use existing component and browser tests; do not add tests that merely assert CSS constants.

## Task: Restore appearance and verify the existing workflow

**Files:** `frontend/src/workspace.css`; optional presentation-only topbar markup in `frontend/src/App.tsx`.

**Interfaces:** No state, callback, prop, API or persistence interface changes.

- [x] Remove the compact teal visual overrides so the original stylesheet supplies colors, typography, spacing and rounded panels.
- [x] Style newer search, return, photo, resource-feedback and mobile controls with the original palette; preserve their dimensions and positioning where needed for usability.
- [x] Run `cd frontend && npm test -- --run` and `npm run build` (113 tests and build passed).
- [x] Run the eight existing Playwright workflows in an isolated temporary data directory (8 passed).
- [x] Inspect desktop and mobile screenshots of the dashboard, folder, source and photo controls; verify long titles, no horizontal overflow and visible returns (1440/1024/768/390/320px).
- [x] Obtain a read-only review confirming appearance-only scope and preservation of mobile/photo controls.
- [x] Back up production data/configuration and publish only the verified frontend build; backend process, source, configuration and original records/files are unchanged.
- [x] Compare public asset hashes: both desktop and mobile load the verified CSS/JavaScript; readiness is 200 and anonymous private-data access remains 401.
- [x] Prepare the validated source, screenshots and report for the existing authorized repository; final publication is followed by a remote commit check.
