# UI Polish and Motion Implementation Plan

> **For agentic workers:** Use subagent-driven-development for the disjoint presentation tasks and review the combined change before completion. User authorization covers the existing design refinement and motion; execute in this chat.

**Goal:** Refine the current LearnFlow interface and add visible, restrained motion across the workspace.

**Architecture:** Preserve React structure and existing green themes. Update each area's existing CSS layer; centralize new animations and transitions in the two current motion stylesheets. Work in the current checkout on a codex branch so all uncommitted functionality is available.

**Tech Stack:** React, TypeScript, CSS, Vitest, Playwright.

## Global Constraints

- Preserve all existing user changes, functionality, product copy, request/data contracts and dependencies.
- Keep green branding, both themes, the default theme and persisted theme/motion preferences.
- Keep the 900px navigation breakpoint, safe-area spacing, 44px mobile controls, focus rings, Escape and focus return.
- New animations require `[data-motion="playing"]` and `prefers-reduced-motion: no-preference`; hover movement also requires `hover: hover`.
- Keep the removed “5 个入口” badge absent. Do not edit backend or deploy.
- Presentation-only edits use existing tests and screenshot inspection; avoid CSS-constant tests. Add behavioral browser tests for the new motion and pause behavior before implementing it.
- Ownership is disjoint. Do not edit another task's files or run git commits; the controller maintains a baseline snapshot and validates the integrated result.

---

### Task 1: Application shell, theme and dashboard

**Files:** Modify `frontend/src/learnflow-design.css`, `frontend/src/theme.css`.

**Interfaces:** Existing `--lf-*` palette and current class names; no React or behavior changes. The motion task owns animations/transitions.

- [x] Refine existing rules in place: desktop sidebar around 240px, more readable topbar and clear primary action, consistent 16/24px rhythm and restrained surface shadow.
- [x] Preserve current dark/light green palettes, clarify neutral backgrounds, border contrast and hover/focus appearance; do not change theme preference behavior.
- [x] Keep the atlas, improve hero balance and responsive content width, reduce visual weight of statistical/card containers, retain mobile breakpoints and typography fit.
- [x] Self-review scoped diff; report files and visual constraints to the controller. Controller runs shared build and screenshot validation.

### Task 2: Navigation and knowledge surfaces

**Files:** Modify `frontend/src/navigation-design.css`, `frontend/src/library-design.css`, `frontend/src/library-light.css`.

**Interfaces:** Existing navigation markup and `--lf-*` tokens; no React or behavior changes. The motion task owns new transitions and animations.

- [x] Reduce learning-tools outer frame strength, enlarge titles/descriptions, improve row spacing and active-state contrast, keep dynamic status indicators and all five destinations.
- [x] Refine file/folder cards, search/filter controls, details and capture surfaces through existing selectors; keep long titles wrapping and actions easy to find.
- [x] Keep the 900px breakpoint, scrollable mobile tool sheet, safe areas, accessible focus and mobile control sizes. Do not restore entry count.
- [x] Self-review scoped diff and report. Controller verifies themes and responsive layouts on the integrated result.

### Task 3: Learning pages and authentication

**Files:** Modify `frontend/src/learning-design.css`, `frontend/src/learning-light.css`, `frontend/src/auth-design.css`.

**Interfaces:** Existing learning/auth markup and tokens; no React or behavior changes. The motion task owns motion. Keep the auth form's deliberate light surface readable in either theme.

- [x] Harmonize learning headings, cards, forms, status/workspace bar, chat, timeline, path and assessment presentation using existing green tokens and consistent spacing.
- [x] Clarify action hierarchy, align control heights and improve long-content layouts; keep progress, source evidence and error states legible.
- [x] Refine login panel and supporting visual spacing using the current composition. Preserve keyboard interactions and responsive breakpoints.
- [x] Self-review scoped diff and report. Controller runs component and browser verification.

### Task 4: Motion behavior and integrated verification

**Files:** Modify `frontend/src/workspace-motion.css`, `frontend/src/study-motion.css`; create `frontend/tests/e2e/ui-motion.spec.ts`.

**Interfaces:** Existing `.app-shell[data-motion]`, `MotionControl`, localStorage preference and reduced-motion media query. Preserve `workspace-appear` name expected by current browser tests.

- [x] Add a mocked-API browser fixture with representative folder/recent material content. Test grouped entry motion, pointer hover feedback, persisted pause, and reduced-motion behavior through real computed styles/Web Animations. Run against baseline and record expected failures.
- [x] Add grouped entrance, short capped staggering, light hover/press transitions, dialog entrance and existing learning-progress refinements. Gate all motion; keep forms and fixed return controls stable. Example selector contract:

```css
@media (prefers-reduced-motion: no-preference) {
  .app-shell[data-motion="playing"] .knowledge-stats article {
    animation: workspace-group-appear 380ms cubic-bezier(.2,.8,.2,1) backwards;
  }
}
```

- [x] Run the new browser tests and existing theme/app tests, the front-end unit suite and production build. Use a temporary runtime directory for any local backend test accounts.
- [x] Capture and inspect deep/light desktop and mobile views; inspect 320/390/900/901/1440px overflow and focus. Write exact evidence to the task report.
- [x] Obtain independent review against the saved pre-change snapshot, fix material findings, rerun only covering checks, update this plan and provide preview screenshots.
