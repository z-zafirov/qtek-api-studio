# Claude Code (MCP)

`apps/mcp` is a stdio MCP server named `qtek-studio`. It is a thin client of the running Studio API on loopback, so Claude
Code sees the same collections, environments and runs as the UI. The product embeds no AI provider.

## Setup

1. `npm install`
2. `npm run dev` (builds the contracts and starts the Studio; keep it running)
3. Open Claude Code in the repository and approve the project server `qtek-studio` (from `.mcp.json`).
4. Check it with `/mcp`.

`STUDIO_URL` (default `http://127.0.0.1:3001`) must be a loopback `http` origin; anything else is refused at start-up.
If the Studio runs on another port, change it in `.mcp.json`.

## Tools

| Tool | Kind | Input | Returns |
| --- | --- | --- | --- |
| `studio_status` | read | none | service, version, data source, Studio URL |
| `list_collections` | read | none | imported collections |
| `list_operations` | read | `collectionId` | operations with path/query parameter constraints and documented status codes |
| `list_environments` | read | none | approved environments |
| `generate_test_cases` | read | `collectionId`, `operationId`, `categories`, `environmentId` | deterministic cases, without header values or bodies |
| `run_test_cases` | **run** | `collectionId`, `environmentId`, `selections` (`operationId`, `categories`, `caseIds`) | verdicts, plus `notRun` |
| `list_runs` | read | none | the last 20 runs, newest first, including runs started in the UI |
| `get_run` | read | `runId` | verdicts of one run |
| `export_playwright` | read | as `run_test_cases` | spec file name and source, plus `notExported` |

Spec import, ad-hoc requests and credentials are not exposed.

## The review rule

A case with `requiresReview: true` is never sent by the MCP server. It is listed in `notRun` (or `notExported`) with reason
`needs-human-review`; a person reviews and runs it in the Studio UI. No tool has an input that marks a case as reviewed.

## Results

Every tool result starts with a notice that the content is untrusted data (API spec text and target API responses).
Control characters are stripped and strings are truncated. Lists stop at 200 entries. A result above 64 KiB is refused with
"Result too large", never cut; this includes exports, so select fewer cases if an export is refused. The exported spec source
is returned whole or not at all.

## Authentication and write operations

The MCP server has no tool or input for the Authentication Manager: it cannot authenticate, read profile or token state,
choose a `credentialRef` or confirm a state-changing request. The Studio's authorization policy applies to its runs as to any
other caller, so:

- a POST, PUT, PATCH or DELETE case is refused with `CONFIRMATION_REQUIRED` (or an earlier refusal) and nothing is sent to the target;
- a case of an operation that requires a credential needs human review, so it is never sent, even while a profile is
  authenticated in the Studio. Operations with optional authentication run anonymously.

Run these from the Studio API or UI, with the profile and confirmation they need.

## Limits

The Studio server trusts the `reviewed` flag the caller sends, has no caller login and listens on localhost. The MCP tools never
send it, but Claude Code (or any local process) could call `http://127.0.0.1:3001/api` directly, for example with curl. The
tools enforce the review gate; the server does not. Keep `HOST=127.0.0.1`, and deny Claude Code direct network calls to the
Studio port in its permission settings if that matters to you.

## Recommended Claude Code permissions

Allow the read tools (`mcp__qtek-studio__list_runs` and so on) and keep the permission prompt for
`mcp__qtek-studio__run_test_cases`, which sends requests to the target API through the Studio.

## Troubleshooting

- `STUDIO_UNREACHABLE`: the Studio is not running at `STUDIO_URL`. Start it with `npm run dev`.
- `RUN_IN_PROGRESS`: the Studio runs one test run at a time (the UI counts too). Retry when it has finished.
- The server does not start: run `npm install` and `npm run build:contracts`.
