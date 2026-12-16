# Secure AI API Test Studio (W0 foundation)

## Prerequisites

Node ≥ 20.19 (developed on 24). No Playwright browsers are needed.

## Start

```
npm install        # or npm ci
npm run dev        # UI http://127.0.0.1:5173, server http://127.0.0.1:3001
curl http://127.0.0.1:3001/api/health
```

## Scripts

`dev`, `build`, `typecheck`, `lint`, `test`, `check:secrets`, `validate` (runs everything).

## Limitations

- Nothing is imported, executed, generated or exported yet; panels read "Not implemented in W0".
- No outbound HTTP, no AI provider, in-memory storage only, no auth.
- Charge is unverified; only the synthetic FALLBACK fixture exists.
- Editing `packages/contracts` during `npm run dev` needs a restart or `npm run build:contracts`.
- The tracked LibreOffice lock file at the repo root should be removed by the operator.
