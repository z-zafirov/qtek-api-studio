# Secure AI API Test Studio

## Mission & scope

A secure-by-default tool for designing and running API tests with optional corporate-approved AI help.
**W0 (done):** workspace skeleton, `GET /api/health`, UI shell, module stubs, secure-default code (destination
allowlist, external `$ref` detector, outbound policy, credential refs, AI mode guard, secret scan), FALLBACK fixture.
**Out of scope in W0:** OpenAPI parsing, outbound HTTP, test generation/runs, reports, Playwright export, AI calls,
persistence beyond memory, auth/RBAC.

## Architecture

Modular monolith, npm workspaces:

```
packages/contracts   Zod schemas + types — single source of truth, consumed via built dist
apps/server          Express API; owns ALL outbound traffic and secrets
  src/modules/       openapi-import, collections, execution, test-design, assertions,
                     test-runs, reporting, playwright-export, security
apps/mcp             stdio MCP server for Claude Code; thin client of /api on loopback
apps/web             React + Vite UI; talks only to relative /api, never to targets
fixtures/            fallback/ (synthetic, FALLBACK) and charge/ (empty, awaiting E2)
tests/               api/ (Playwright, API-only) and fixtures/ (Vitest)
scripts/ docs/
```

## Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | build contracts, start server (:3001) and web (:5173) |
| `npm run build` | build contracts, server, web |
| `npm run typecheck` | tsc across all workspaces and root files |
| `npm run lint` | eslint, zero warnings |
| `npm test` | Vitest, then Playwright API tests |
| `npm run check:secrets` | repository secret scan |
| `npm run validate` | check:secrets, lint, typecheck, test, build |

## Security rules

- Deny unknown destinations: every outbound call goes through `evaluateDestination` first (exact origin match).
- Never follow redirects (`OUTBOUND_HTTP_POLICY.redirect === 'manual'`); never resolve external `$ref`s.
- Secrets live server-side only: never in logs, prompts, exports, Git or browser storage.
- No production credentials, ever.
- Only approved corporate AI (Claude Code) and only through `apps/mcp`: loopback Studio API only, no URL, header, credential or `reviewed` input, untrusted-data notice and size caps on every result. The product embeds no AI provider.
- Never invent Charge URLs, endpoints, auth or response codes. Charge is unverified until the E2 handoff.
- Fixtures are labelled FALLBACK.
- Never weaken a security policy, rule or validation script to make a check pass; fix the code instead.

## Engineering rules

- TDD: write the failing test first.
- TypeScript strict, no `any`.
- Zod at every boundary; errors use the `ErrorEnvelope` shape.
- Small commits; never push to main.
- Contract changes are recorded in `docs/decisions.md` in the same commit.
- Report actual evidence (command output), never invented numbers.
- W1 must call `evaluateDestination` and use `OUTBOUND_HTTP_POLICY` for any outbound request.

## Charge status

Unverified by the E2 contract. The `qacraft-charge` target stays disabled with no origin. `charge-demo`
(`https://charge-api.qacraft.org`, GET/HEAD/OPTIONS only) exists only behind `CHARGE_DEMO_ENABLED=true`; it was verified by
W1 live discovery, not by the E2 contract. `https://charge-web.qacraft.org/` is a demo web UI, not an API origin.
