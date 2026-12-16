# W2 test matrix — playbook-derived, not E3-reviewed

No E3/E4 handoff exists under `docs/inputs/`, so the CH-01..CH-08 mapping below comes from playbook §20 and is **not E3-reviewed**.
Charge-derived cases are generated from the cached copy of the live Charge spec (`docs/inputs/api/charge.openapi.json`); no network call is made.
Expected statuses come from what that spec documents, not from the E2 contract. Synthetic data is labelled FALLBACK.

| CH | W2 coverage on `list_stations_api_stations_get` | Notes |
| --- | --- | --- |
| CH-01 | Positive baseline case, asserts status 200. | No schema assertion: the documented 200 schema is `{}`. |
| CH-02 | Boundary cases for `country`: lengths 1 (invalid), 2 (valid), 3 (invalid). | No filter-semantics assertion. |
| CH-03 | Not generated. | No documented value or expectation. |
| CH-04 | Negative cases for `page`, `page_size` and `country`; assert the documented 422. | A 400 is never assumed; the spec documents none. |
| CH-05, CH-06 | Not generated as executable. | They need auth or state; deferred. |
| CH-07 | W3 (test runs). | |
| CH-08 | Boundary cases plus the synthetic pairwise fixture. | Charge has no enum or boolean parameter, so the pairwise report is the labelled synthetic A/B/C fixture, not a Charge schema. |

## Boundary values generated for `GET /api/stations`

| Parameter | Value | Valid | Asserted status |
| --- | --- | --- | --- |
| `page` | 0 / 1 | no / yes | 422 / 200 |
| `page_size` | 0 / 1 / 100 / 101 | no / yes / yes / no | 422 / 200 / 200 / 422 |
| `country` | length 1 / 2 / 3 | no / yes / no | 422 / 200 / 422 |

`status` has no documented constraint: a `missing-constraint` warning is reported and no case is generated.
