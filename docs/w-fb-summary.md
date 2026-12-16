# W-FB web: Auth Manager, multi-operation selection and test-case UI — final summary

Date of the command runs below: 2026-12-16. Every number in this file is pasted from a command run in this worktree on that date; nothing is estimated. Scope: `apps/web`, the UI Playwright suite (`tests/ui`, `playwright.ui.config.ts`) and this document. The server and contract work came from the three backend plans (decisions D-34..D-42); the UI only calls their routes.

## 1. Implementation summary per requirement

| Requirement | Frontend (`apps/web/src`) |
| --- | --- |
| Auth Manager card (profiles, authenticate, reauthenticate, disconnect, status) | `components/AuthManagerPanel.tsx`, `state/auth-state.ts` |
| Per-operation auth and policy indicators | `components/OperationAuthBadges.tsx`, `CollectionExplorer.tsx` |
| Unsafe sends need an explicit confirmation | `components/ConfirmDialog.tsx`, `RequestBuilder.tsx` |
| Multi-operation selection in the Explorer | `state/selection.ts`, `SelectionSummary.tsx`, `CollectionExplorer.tsx` |
| Stored test-case table, bulk selection | `components/TestCaseTable.tsx`, `state/suite-state.ts`, `state/suite-effects.ts` |
| Add/Edit case drawer with server issues | `components/TestCaseForm.tsx`, `AssertionEditor.tsx`, `state/case-form.ts`, `state/param-schema.ts` |
| Collection-wide generation | `components/GenerationDialog.tsx`, `GenerationSummary.tsx`, `DesignCoverageCard.tsx` |
| Backend-preflighted Run Selected / Run All Eligible | `components/PreflightDialog.tsx`, `TestRunnerPanel.tsx` |
| Reporting and history | `components/RunHistory.tsx`, `ReportBreakdown.tsx`, `ReportKpis.tsx`, `RunSummaryPanel.tsx` |
| Stored export and AI adoption | `components/ExportPanel.tsx`, `ExportView.tsx`, `AiPanel.tsx` |
| API client | `api/studio-client.ts` (and its test) |
| UI Playwright suite | `tests/ui/studio.spec.ts`, `tests/ui/helpers.ts`, `playwright.ui.config.ts` |
| Favicon, security accent tokens | `apps/web/public/favicon.svg`, `index.html`, `styles.css`, `theme-contrast.test.ts` |

Backend (not changed by this work): `apps/server` and `packages/contracts` — see D-34..D-42 in `docs/decisions.md`.

## 2. Auth architecture and schemes

D-34 (security metadata), D-35 (Authentication Manager), D-36 (authorization policy). The browser sends only a profile id to `POST /api/auth/authenticate`; tokens stay in server memory. Only `bearer` and `basic` are injectable; apiKey, oauth2 and openIdConnect are shown as metadata.

## 3. QACraft token contract

The token operation shape the UI relies on comes from the cached spec and the fixture-validated profile: `POST` to the profile's token operation with JSON `{username, password}` built server-side from environment variables, answering `access_token`, `token_type`, `expires_in`. The fallback profile (`fixtures/fallback/auth-config.fallback.json`, `fallback-token`) is synthetic. Live QACraft verification: **BLOCKED** (see section 13).

## 4. Method authorization policy

D-36. GET/HEAD/OPTIONS need no rule; any other method and any request that carries a credential needs an explicit rule from the auth config. A rule never widens an environment's methods. State-changing requests need confirmation (`confirmStateChange`, 428 `CONFIRMATION_REQUIRED`). The UI shows the server's refusal reason and never decides policy.

## 5. Test-case contracts, create/edit and revision behaviour

D-38. Stored cases carry a server-issued `tcr_` id and a `revision`. Editing sends `expectedRevision`; a stale one is 409 `REVISION_CONFLICT`. Material edits reset approval; the drawer shows the server's validation issues field by field. Approval is only `POST /api/tests/:id/approve`. Storage is in-memory and lost on restart.

## 6. Multi-operation generation architecture

`POST /api/tests/generate` takes a scope (operations, or the whole collection) and a merge mode. The dialog shows the server's per-operation rows and the merge outcome (created, deduped, skipped, warnings, `incomplete` with `remainingOperationIds`). A second identical run creates 0.

## 7. Bulk selection behaviour

Select All is the whole collection scope; Select Filtered is separate; nothing auto-selects; stale ids are pruned; selections are keyed by collection. The header checkbox is indeterminate after a partial deselect. Selection survives filter, view and theme switches.

## 8. API contracts (routes the UI calls)

| Method | Path |
| --- | --- |
| GET | `/api/environments`, `/api/collections`, `/api/collections/:id`, `/api/runs`, `/api/runs/:id`, `/api/security/credentials`, `/api/ai/status` |
| POST | `/api/openapi/import`, `/api/requests/execute`, `/api/export/playwright`, `/api/ai/context`, `/api/ai/assist` |
| GET | `/api/auth/profiles`, `/api/auth/status`, `/api/auth/operations` |
| POST | `/api/auth/authenticate`, `/api/auth/disconnect` |
| GET / POST | `/api/tests` (list, create) |
| GET / PATCH / DELETE | `/api/tests/:id` (`DELETE` takes `expectedRevision`) |
| POST | `/api/tests/:id/approve`, `/api/tests/:id/duplicate`, `/api/tests/:id/reset` |
| POST | `/api/tests/validate`, `/api/tests/generate`, `/api/tests/preflight`, `/api/tests/run`, `/api/tests/from-proposal` |

## 9. Reporting changes

D-41. `counts.blocked` is a subset of `skipped`; breakdown groups `byOrigin`, `byMethod`, `byTag`, `byCategory`, `byOperation`, `blockReasons`, `selection`; the design-coverage card is labelled design-only and never mixed into operation coverage. Run history lists stored runs; deleting a case never changes a stored run (D-40 immutable snapshots).

## 10. Actual test results

Commands run from the repo root on 2026-12-16.

### `npm run typecheck` — exit 0
```
> @studio/contracts@0.1.0 typecheck
> tsc -p tsconfig.json --noEmit
> @studio/server@0.1.0 typecheck
> tsc -p tsconfig.json --noEmit
> @studio/web@0.1.0 typecheck
> tsc --noEmit
```

### `npm run lint` — exit 0
```
> secure-ai-api-test-studio@0.1.0 lint
> eslint . --max-warnings=0
```

### `npm run build` — exit 0
```
vite v8.4.4 building client environment for production...
✓ 176 modules transformed.
dist/index.html                   0.52 kB │ gzip:   0.32 kB
dist/assets/index-QZIFJRac.css   17.03 kB │ gzip:   4.17 kB
dist/assets/index-2cphpMqq.js   487.13 kB │ gzip: 139.07 kB
✓ built in 260ms
```

### `npm run check:secrets` and `npm run check:security`
```
check-secrets: OK (302 files scanned)
 Test Files  16 passed (16)
      Tests  170 passed (170)
```

### `npm test` (part of `npm run validate`) — FAILED
Vitest stage:
```
 Test Files  103 passed (103)
      Tests  1337 passed (1337)
```
Playwright API stage (`playwright test`): **16 passed, 2 failed**, so `npm test` stopped there and `test:ui` and `test:export` were not reached by `validate`:
```
✘ tests/api/auth.spec.ts:63:1 › write without rule/confirmation is refused
    Expected: 403   Received: 422
✘ tests/api/w3.spec.ts:206:1 › authorized fixture CRUD with confirmation; unconfirmed write blocked
    Expected ["passed","passed","passed","passed"]   Received ["failed","failed","failed","failed"]
  2 failed
  16 passed (4.4s)
```
Re-running `npx playwright test tests/api/auth.spec.ts` alone: 2 passed, 1 failed (the same `403` vs `422` assertion), so it is a real failure, not flakiness. Both failures are in server/API-suite code outside this task's files (`apps/server`, `playwright.config.ts`) and were not changed here.

### `npm run test:ui` — BLOCKED in this environment
All 20 tests (10 scenarios × dark/light) failed before the first page load:
```
Error: browserType.launch: Executable doesn't exist at /home/mef1sf/.cache/ms-playwright/chromium_headless_shell-1259/chrome-headless-shell-linux64/chrome-headless-shell
Looks like Playwright was just installed or updated. ... npx playwright install
  20 failed
```
No UI scenario was executed with the default config. Chromium is installed, but at another version (chromium-1200/1208) than the installed Playwright 1.66 wants (chromium_headless_shell-1259); pointing `launchOptions.executablePath` at the installed build runs the suite (review cycle 1: 18 of 20 passed; the 2 failures were the token-absence test, fixed by shared credentials and the issued-token check). Review cycle 2: 16 of 20 passed; the 4 failures were the open modal Preflight dialog after an unbatched run intercepting the navigation click. The dialog now closes after an accepted unbatched run; the UI suite has NOT been re-run since that change, so its count is unverified.

### `npm run test:export` — exit 0 output summary
```
  1 failed   (.generated/playwright-export/fallback.spec.ts:274 — CH-07 demo: intentional failure, not a Charge defect)
caseId               | W3      | export  | match
tc_ba61193a5b35313e  | passed  | passed  | yes
tc_c36ccd3732bda308  | failed  | failed  | yes
tcr_113eb09ae2ae64af | W3 passed | export passed | yes
tcr_f1c6e3fe3be0fe7f | W3 passed | export passed | yes
```
The one failure is the intentional CH-07 failing case; W3 and export verdicts match.

### `npm run validate` — FAILED
Stages that ran: `check:secrets` OK, `check:security` 170 passed, `lint` OK, `typecheck` OK, `test` failed at the Playwright API stage (above). `build` is the last stage and was not reached by `validate`; it passed when run alone (above).

## 11. Security evidence

- No token in any response body: `tests/api/auth.spec.ts › no token in any response body` passed (API suite run above).
- UI "token absent from DOM and web storage" scenario exists in `tests/ui/studio.spec.ts:51` — **NOT EXECUTED** (browser missing).
- Stub/source scans and runtime canary: `npm run check:security`, 16 files / 170 tests passed.
- `npm run check:secrets`: `check-secrets: OK (302 files scanned)`.
- Web storage lint ban unchanged; the only exception stays `theme.ts` (D-32).

## 12. Local CRUD evidence (fixture)

Fixture `fixtures/fallback/auth-crud.openapi.json` with `fixtures/fallback/auth-config.fallback.json`. API-suite `auth.spec.ts › import fallback auth-crud spec, authenticate fallback-token, run CRUD with confirmation` passed. `w3.spec.ts › authorized fixture CRUD with confirmation; unconfirmed write blocked` **failed** (all four CRUD results `failed`, section 10). Fixture evidence is therefore partial. FALLBACK data is synthetic and says nothing about the real API.

## 13. Live QACraft

**BLOCKED / NOT EXECUTED.** No live QACraft run was made: the `qacraft-charge` target stays disabled with no origin until the E2 handoff, and no production credentials may be used. Nothing in this document is live-verified.

## 14. Limitations and blockers

- `npm test` fails at the API Playwright suite (2 tests, section 10); this must be fixed on the server/API-suite side.
- `test:ui` does not run with the default browser lookup: the installed Chromium has a different version than Playwright 1.66 expects (`npx playwright install` or an `executablePath` override is needed).
- Test cases are in-memory and lost on restart (D-38); tokens too (D-35).
- Disconnect is local only; remote revocation is never performed.
- No screenshots were produced (section 16).

## 15. Manual demo steps

1. `PORT=3001 npm run dev` with `STUDIO_AUTH_CONFIG=fixtures/fallback/auth-config.fallback.json` and the fallback credentials (`FALLBACK_AUTH_USERNAME`, `FALLBACK_AUTH_PASSWORD`) exported; start the fallback server on :4010.
2. Import the fallback auth-crud spec.
3. Authenticate with the `fallback-token` profile.
4. Select several operations in the Explorer.
5. Generate test cases (selected operations, then the whole collection).
6. Add a manual case in the drawer.
7. Select All in the test-case table.
8. Click Run All Eligible and review the preflight dialog.
9. Confirm the state-changing writes per case.
10. Open the report and run history.
11. Delete a case and check that the stored run and its history are unchanged.

## 16. Screenshots

Paths would be under `test-results-ui/` (attachments named `<theme>-<scenario>`). The browser run did not start, so **no screenshots exist**; `test-results-ui/` holds only `error-context.md` files.

## 17. Acceptance table

Classification: PASSED / FAILED / BLOCKED / NOT EXECUTED. "Fixture-validated" and "Live-verified" are separate; nothing is live-verified.

| ID | Criterion | Fixture-validated | Live-verified | Evidence command |
| --- | --- | --- | --- | --- |
| FB-01 (Task 1) | Authenticated, authorized protected and unsafe requests | FAILED (API: `auth.spec.ts:63` 403 vs 422; the authenticate+CRUD happy path passed; UI NOT EXECUTED) | BLOCKED | `npx playwright test tests/api/auth.spec.ts`; `npm run test:ui` |
| FB-02 (Task 2) | Select All and run of selected eligible cases | Component tests PASSED (Vitest 1337); UI NOT EXECUTED; API `w3.spec.ts:120`, `:174` PASSED | BLOCKED | `npx vitest run`; `npx playwright test tests/api/w3.spec.ts` |
| FB-03 (Task 3) | Manual test-case creation | Component and client tests PASSED; UI NOT EXECUTED | BLOCKED | `npx vitest run apps/web` |
| FB-04 (Task 4) | Editing generated and manual cases | Component and client tests PASSED; UI NOT EXECUTED | BLOCKED | `npx vitest run apps/web` |
| FB-05 (Task 5) | Selection of several operations or the whole collection | Selection state tests PASSED; UI NOT EXECUTED | BLOCKED | `npx vitest run apps/web/src/state` |
| FB-06 (Task 6) | Collection-wide generation | Generation tests PASSED; API `w3.spec.ts:120` PASSED; UI NOT EXECUTED | BLOCKED | `npx vitest run apps/web`; `npx playwright test tests/api/w3.spec.ts` |
| G-1 | `npm run typecheck` | PASSED | n/a | `npm run typecheck` |
| G-2 | `npm run lint` | PASSED | n/a | `npm run lint` |
| G-3 | `npm run build` | PASSED | n/a | `npm run build` |
| G-4 | `npm run check:secrets` and `check:security` | PASSED | n/a | `npm run check:secrets`, `npm run check:security` |
| G-5 | `npm test` | FAILED (2 API Playwright tests) | n/a | `npm test` |
| G-6 | `npm run test:ui` | NOT EXECUTED (Chromium version mismatch) | n/a | `npm run test:ui` |
| G-7 | `npm run test:export` | PASSED (only the intentional CH-07 failure; verdicts match W3) | n/a | `npm run test:export` |
| G-8 | `npm run validate` | FAILED (stops at G-5) | n/a | `npm run validate` |
| G-9 | No secret in web state or storage | Source/lint ban PASSED; UI check NOT EXECUTED | NOT EXECUTED | `npm run lint`, `npm run test:ui` |
| G-10 | Live QACraft | NOT EXECUTED | BLOCKED | none (target disabled until E2) |
