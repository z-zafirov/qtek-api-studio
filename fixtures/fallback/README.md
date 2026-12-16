# ⚠️ FALLBACK — synthetic, fictional, NOT Charge

Everything in this directory is invented for local development. It is **not** evidence of how any real
Charge API behaves and must never be presented as such.

It is used by W1 for offline execution against the local fallback origin `http://127.0.0.1:4010`.

`pairwise-synthetic.json` is a synthetic A/B/C factor set for the W2 pairwise demo; it describes no Charge operation.

`auth-crud.openapi.json` describes a synthetic auth and CRUD surface (token endpoint, bearer-protected `/fallback/v1/test-resources`, basic, public, optional and combined-scheme probes). It is served at `/fallback/auth-crud/openapi.json`. The token endpoint and the credential-protected routes need `FALLBACK_AUTH_USERNAME` and `FALLBACK_AUTH_PASSWORD` set when starting the fallback server; without them the token endpoint answers 503. Resources live in memory and are capped. It is not evidence of how any real Charge API authenticates.
