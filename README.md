# Secure AI API Test Studio (W1: OpenAPI import and secure execution)

## Prerequisites

Node ≥ 22 (developed on 24). No Playwright browsers are needed.

## Start

```
npm install        # or npm ci
npm run dev        # three processes: UI :5173, server :3001, local FALLBACK fixture API :4010
curl http://127.0.0.1:3001/api/health
```

If your shell exports `PORT`, set it explicitly: `PORT=3001 npm run dev`.

Import `http://127.0.0.1:4010/fallback/docs` (Swagger UI URL) to work fully offline against the synthetic FALLBACK.
The QACraft Charge demo API (`https://charge-api.qacraft.org`) is disabled unless the server starts with
`CHARGE_DEMO_ENABLED=true`; `CHARGE_DEMO_ENABLED=true npm run smoke:charge` runs a read-only live smoke test.

## Export to Playwright

Generate cases, tick them (mark review-gated ones reviewed), then **Export selected to Playwright**. The server returns one
self-contained `@playwright/test` TypeScript file as text (`POST /api/export/playwright`, same body as a test run). The panel
shows it with Copy, Download, the warnings and the setup. To run it in another project:

```
npm i -D @playwright/test@1.66.0 ajv@8.20.0
STUDIO_ENVIRONMENT_ID=charge-fallback npx playwright test studio-charge-fallback-<id>.spec.ts
```

- `STUDIO_ENVIRONMENT_ID` picks the target. It must be one of the approved environments embedded in the file; anything else is refused before a request is sent. The default is the environment you exported for.
- `STUDIO_BEARER_TOKEN` is read only for operations that need authentication. No credential is ever written into the file.
- Requests never follow redirects (`maxRedirects: 0`), and a 3xx answer is the response.
- A case that needs review and was not reviewed, a case with no assertions, an unsupported serialization, a refused request and an OPTIONS operation are marked (`skipped` or `blocked`) with a comment and a warning; nothing is dropped silently. A schema that cannot be asserted fails with the same message a run gives.
- The CH-07 case fails by design (it expects status 418).

`npm run test:export` generates the FALLBACK suite, type-checks it with `tsc`, runs it with Playwright against an in-process
fixture on an ephemeral port, and compares its per-case verdicts with a W3 run of the same cases. Output is under
`.generated/playwright-export/` (gitignored). The read-only Charge suite runs only with `CHARGE_DEMO_ENABLED=true npm run test:export:charge`
(never as part of `npm test`); otherwise the script prints `Charge suite: NOT EXECUTED`. The exported file has no
private-address or DNS-pinning protection: it relies on exact approved origins. Under `@playwright/test` it clears every
inheritable `use` option and turns tracing off; with `STUDIO_BEARER_TOKEN` set, use the list or JSON reporter, because
HTML reports include request headers.

## Scripts

`dev`, `build`, `typecheck`, `lint`, `test` (includes `test:export`), `test:export`, `check:secrets`, `check:security` (G7/G8 leakage, egress and MCP boundary suite), `validate` (runs everything).

## Limitations

- The server trusts the `reviewed` flag the caller sends and has no login: the review gate holds for the MCP tools and the UI, not for a direct API call.
- No infrastructure egress control exists; protection is application-level (destination allowlist, no redirects, no external `$ref`).
- The Playwright export does not cover OPTIONS operations (blocked and marked), and the exported code does not replicate the studio's DNS pinning or private-address block: it relies on the exact approved origins.
- Test runs are in-memory (20 runs), sequential, one at a time, max 20 cases and 60 s per run, no retries. The Playwright Golden Path (`tests/api/w3.spec.ts`) starts its own FALLBACK fixture server on :4010, so stop `npm run dev` before `npm test`.
- Swagger 2.0 and external `$ref`s are refused. Swagger UI pages that build the spec URL in JavaScript are not guessed: provide the direct URL or upload the file.
- Array/object parameters (e.g. `deepObject`) and server path prefixes are not executed; Basic auth is not applied; production has no credential source, so protected operations return `CREDENTIAL_UNAVAILABLE`.
- Charge 200 responses have empty schemas in the live spec; Charge is verified only by W1 discovery, not by the E2 contract.
- In-memory storage only (20 collections), no auth.
- Editing `packages/contracts` during `npm run dev` needs a restart or `npm run build:contracts`.
- The tracked LibreOffice lock file at the repo root should be removed by the operator.

## Claude Code (MCP)

`apps/mcp` lets Claude Code read the Studio's collections, environments and runs, generate test cases, run those that need
no review and export them to Playwright. With `npm run dev` running, open Claude Code in the repository and approve the
`qtek-studio` server from `.mcp.json`. It talks only to the Studio API on loopback; no AI provider is embedded in the product.
Setup, tools and limits: [docs/claude-code-mcp.md](docs/claude-code-mcp.md).
