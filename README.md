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

## Scripts

`dev`, `build`, `typecheck`, `lint`, `test`, `check:secrets`, `validate` (runs everything).

## Limitations

- Playwright export and AI are not implemented; the AI panel reads "Not implemented in W0".
- Test runs are in-memory (20 runs), sequential, one at a time, max 20 cases and 60 s per run, no retries. The Playwright Golden Path (`tests/api/w3.spec.ts`) starts its own FALLBACK fixture server on :4010, so stop `npm run dev` before `npm test`.
- Swagger 2.0 and external `$ref`s are refused. Swagger UI pages that build the spec URL in JavaScript are not guessed: provide the direct URL or upload the file.
- Array/object parameters (e.g. `deepObject`) and server path prefixes are not executed; Basic auth is not applied; production has no credential source, so protected operations return `CREDENTIAL_UNAVAILABLE`.
- Charge 200 responses have empty schemas in the live spec; Charge is verified only by W1 discovery, not by the E2 contract.
- In-memory storage only (20 collections), no auth.
- Editing `packages/contracts` during `npm run dev` needs a restart or `npm run build:contracts`.
- The tracked LibreOffice lock file at the repo root should be removed by the operator.
