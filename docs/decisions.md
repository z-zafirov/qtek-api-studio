# Decisions

- **D-1** npm workspaces modular monolith (`packages/*`, `apps/*`).
- **D-2** Contracts are consumed through the built `dist`; every script builds them first.
- **D-3** Fallback origin `http://127.0.0.1:4010` is reserved for the W1 local fallback; W0 ships a static fixture only.
- **D-4** The Charge target is disabled and unverified with no origin; the charge-web URL is not an API origin.
- **D-5** Outbound policy is `redirect: 'manual'`; external OpenAPI refs are refused.
- **D-6** `tests/` replaces the playbook's `e2e/`; Playwright is API-only and installs no browsers.
- **D-7** AI mode defaults to `disabled`; `mock` is allowed; `live` is refused.
- **D-8** No helmet, cors, supertest or dotenv; headers are set by hand, the UI is same-origin via the Vite proxy.
- **D-9** The server binds to 127.0.0.1 by default.
