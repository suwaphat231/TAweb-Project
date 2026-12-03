# Admin Clear Report Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development or superpowers:executing-plans.

**Goal:** Admin clears CONFIRMED Lab Boy reports (one or several) so the student is no longer flagged.

**Architecture:** One new action in the existing report state machine, sent through `POST /reports/:id/actions`; checkboxes on the existing admin report table. No new endpoint, no schema change.

**Tech Stack:** Go/Gin/GORM, React/TypeScript/React Query, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-03-admin-clear-report-design.md`

## Global Constraints
- CONFIRMED → WITHDRAWN only; no reason and no notifications; nothing deleted; no new dependency.
- Student-facing text never names the reporter or says whether it was a student.
- Do not commit unless the user asks (replaces the usual commit steps).

## Review Focus
1. Appeal pending when cleared: leaves the instructor's appeal queue and the student does not see "pending" (Task 1 test).
2. Same report cleared twice / changed meanwhile: second call fails, no duplicate history row (Task 1 test).
3. Selection after changing page, filter or search: hidden rows are never cleared (Task 2 test).
4. Some of N requests fail: user is told how many succeeded and failed (Task 2 test).
5. Clicking a checkbox must not open the report (Task 2 test).

### Task 1: Backend action `admin_clear`

**Files:** Modify `labassist-backend/reports/workflow.go`, `reports/handler.go` (`actionAudit`, `Act`, package and `Act` doc comments), `routes/routes.go:264` comment. Test `reports/workflow_test.go`, `reports/integration_test.go`.

**Interfaces produced:** `ActionAdminClear Action = "admin_clear"`; rule `{from: CONFIRMED, to: WITHDRAWN, by: byAdmin, needsReason: false}`; appended last in `allActions`.

- [ ] Failing unit test `TestAdminClear`: admin on CONFIRMED with empty reason → WITHDRAWN; every other status → denial; reporter, otherInst, student, staffUser → `Forbidden`.
- [ ] Update `TestOnlyReporterActs`: admin's `AllowedActions(CONFIRMED)` is exactly `[admin_clear]`; others stay empty.
- [ ] Failing integration test: admin clears a CONFIRMED report with a pending appeal → status WITHDRAWN; `database.ConfirmedRecordCounts` for the student drops; `reconsideration_requested_at` nil; student record appeal outcome is `overturned`; no new notification; second identical call is not 200 and adds no history row.
- [ ] Run `go test ./reports/` → FAIL (undefined `ActionAdminClear`). Check the integration tests actually ran and were not skipped.
- [ ] Implement. In `CheckAction`, `byAdmin` denies non-admin as Forbidden. In `Act`, for this action: if `r.ReconsiderationRequestedAt != nil`, set `ClearReconsideration` and `Review = DecisionNotSubstantiated` (this is what stops the student's appeal showing "pending").
- [ ] `notificationsFor` already returns nil for this action; leave it.
- [ ] Run `go test ./reports/ ./database/` → PASS.

### Task 2: Admin UI

**Files:** Modify `labassist-frontend/src/types/index.ts:1150` (add `'admin_clear'`), `components/reports/ReportList.tsx`, `pages/admin/AdminReports.tsx`, `pages/reports/ReportDetailPage.tsx`. Test: create `pages/admin/AdminReports.test.tsx`.

**Interfaces:** consumes `reportsApi.act(id, 'admin_clear')`. `ReportList` gains optional `onClearSelected?: (ids: number[]) => ReactNode`, rendered above the table; when set, rows with status `CONFIRMED` get a checkbox and the header a "เลือกทั้งหมด" checkbox. Selection is limited to rows currently shown (intersect with `rows`). Other callers unchanged.

- [ ] Failing tests (mock `reportsApi`): only CONFIRMED rows have checkboxes; select-all then "ล้างที่เลือก (2)" → confirm modal → `act` called once per id with `'admin_clear'`; checkbox click does not navigate; one rejected call → toast `ล้างแล้ว 1 รายการ ไม่สำเร็จ 1 รายการ`; changing search drops hidden ids from the count.
- [ ] Run `npx vitest run src/pages/admin/AdminReports.test.tsx` → FAIL.
- [ ] Implement with the existing `Modal`, `Button`, `useToast`; `Promise.allSettled`; invalidate `['admin-reports']` after. Checkbox cell stops click and keydown propagation. Each checkbox has an `aria-label` with the student name.
- [ ] Modal text: `ล้างรายงาน N รายการ — รายงานจะไม่มีผลต่อนักศึกษาอีก ประวัติยังถูกเก็บไว้ กู้คืนไม่ได้`.
- [ ] Page subtitle: `รายงานพฤติกรรม Lab Boy ที่อาจารย์ส่งแล้ว — แอดมินล้างรายงานที่ไม่มีมูลได้ การยืนยันรายงานเป็นของอาจารย์`.
- [ ] `ReportDetailPage`: `actionInfo.admin_clear` = label `ล้างรายงาน`, `danger-ghost`, `needsReason: false`, prompt as the modal text without the count; add to `ACTION_ORDER`; its confirm button uses `danger`; reword the `readOnly` note so it does not claim view-only when `actions` includes it (hide the note then).
- [ ] Run `npx vitest run` and `npx tsc --noEmit` → no new failures (compare with a run before the change; some failures pre-exist).

### Task 3: Verify and record
- [ ] In the running app, as admin: clear one report; confirm the instructor's applicant list no longer flags the student.
- [ ] Update memory `project_report_instructor_only.md`: admin can clear CONFIRMED reports.
