# QACraft Charge API: verified contract evidence (W1)

Status: **verified by W1 live discovery on 2026-12-16 (curl, no JavaScript executed). This is not the E2 contract.**
The `charge-demo` environment exists only behind `CHARGE_DEMO_ENABLED=true`; `qacraft-charge` stays disabled.

## Evidence labels

- **live**: fetched from `https://charge-api.qacraft.org` during this run.
- **verified cached**: `charge.openapi.json` in this directory (pretty-printed copy of the live spec, one redaction below).
- **synthetic**: the local FALLBACK fixture under `fixtures/fallback`; fictional, not evidence of Charge behaviour.

## Discovery

- Swagger UI: `GET https://charge-api.qacraft.org/docs` returns 200 `text/html`; its inline script holds `SwaggerUIBundle({ url: '/openapi.json', ... })`. There is no `configUrl` and no external initializer.
- Specification: `GET https://charge-api.qacraft.org/openapi.json` returned 200 `application/json`, 21446 B, no redirects (`server: cloudflare`, 2026-12-16 09:40 UTC).
- API origin: `https://charge-api.qacraft.org`. The spec has **no `servers`**, so the origin is taken from the discovery URL only.
- Original sha256: `f32af8d1d30087e9453354e6cdffa84872daddc904af10571c486f2c0d5ce120`.
- Committed sha256 (`charge.openapi.json`): `4139217089cb5fbdde15ca38280c8eb4e57c1ae4f935afea46753a99fcfd0897`.

## Documented deviation (redaction)

`components.schemas.TokenRequest.examples[0].password` is committed as `"***"`. The original is a public demo credential; it trips the `credential-assignment` rule of `npm run check:secrets`, and the repository forbids committing credentials and weakening the scanner.

## Operations (OpenAPI 3.1.0, "QACraft Charge API" 1.0.0)

| Method | Path | operationId | Auth |
| --- | --- | --- | --- |
| POST | `/auth/token` | `create_token_auth_token_post` | public |
| GET | `/api/stations` | `list_stations_api_stations_get` | public |
| POST | `/api/stations` | `create_station_api_stations_post` | Bearer or Basic |
| GET | `/api/stations/{station_id}` | `get_station_api_stations__station_id__get` | public |
| PUT | `/api/stations/{station_id}` | `update_station_api_stations__station_id__put` | Bearer or Basic |
| DELETE | `/api/stations/{station_id}` | `delete_station_api_stations__station_id__delete` | Bearer or Basic |
| GET | `/api/tariffs` | `list_tariffs_api_tariffs_get` | public |
| POST | `/api/sessions` | `start_session_api_sessions_post` | Bearer or Basic |
| GET | `/api/sessions` | `list_sessions_api_sessions_get` | Bearer or Basic |
| POST | `/api/sessions/{session_id}/stop` | `stop_session_api_sessions__session_id__stop_post` | Bearer or Basic |
| GET | `/api/sessions/{session_id}` | `get_session_api_sessions__session_id__get` | Bearer or Basic |
| GET | `/api/receipts` | `list_receipts_api_receipts_get` | Bearer or Basic |
| GET | `/api/receipts/{receipt_id}` | `get_receipt_api_receipts__receipt_id__get` | Bearer or Basic |
| POST | `/admin/reset` | `reset_admin_reset_post` | Bearer or Basic |
| GET | `/soap` | `soap_get_soap_get` | public |
| POST | `/soap` | `soap_post_soap_post` | public |
| GET | `/soap/wsdl` | `soap_wsdl_soap_wsdl_get` | public |
| GET | `/health` | `health_health_get` | public |

The public read-only GETs are `/api/stations`, `/api/stations/{station_id}`, `/api/tariffs`, `/health`, `/soap` and `/soap/wsdl`.

## Authentication

Security schemes: `HTTPBasic` (http/basic) and `HTTPBearer` (http/bearer); the token comes from `POST /auth/token`. W1 supports neither in production: no credential source is configured, so protected operations return `422 CREDENTIAL_UNAVAILABLE`. Basic is a known gap even with a resolver.

### `POST /auth/token` (as read from `charge.openapi.json`; W1 discovery, not the E2 contract)

- Request: JSON `{username, password}`.
- 200: `{access_token, token_type, expires_in}`. Error responses: 401 (wrong credential) and 422 (bad body).
- Bearer is used by driver operations; HTTPBasic by staff writes.
- Live token acquisition: **BLOCKED** until an operator supplies a credential profile and credentials (`STUDIO_AUTH_CONFIG` and environment variables).
- Live writes: **BLOCKED**: `charge-demo` allows GET/HEAD/OPTIONS only.
- The synthetic FALLBACK auth/CRUD fixture (D-37) exercises the mechanism locally; it proves nothing about Charge.

## Formats

JSON; XML via `Accept` or `?format=xml` according to the descriptions. XML and SOAP bodies are shown as text and never rendered.

## Constraints present in the spec

`minLength`/`maxLength` on `country`, `page` >= 1, `page_size` 1-100, integer IDs. The generator copies these verbatim.

## Limitations

- 200 responses carry an empty schema `{}` (W2 limitation; nothing is invented around it).
- No `servers` block.
- `status` is documented in a description, not as an enum.
- The network is not sandboxed at process level; infrastructure egress controls are outside W1. Application-level protection is the exact-origin allowlist, the pinned DNS lookup and the blocked-address check in `outbound-http.ts`.
