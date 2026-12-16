/**
 * G6 evidence: generate a Playwright suite from the studio, type-check it with tsc, execute it with Playwright
 * and compare its per-case verdicts with a W3 run of the same cases. Everything runs in-process on ephemeral ports:
 * the FALLBACK fixture and the studio are started here, so port 4010 is never used.
 * The Charge suite runs only when asked for (`--charge`, i.e. `npm run test:export:charge`) with CHARGE_DEMO_ENABLED=true,
 * so `npm test` never depends on the network (read-only GET operations that need no credential).
 */
import {
  ExportPlaywrightResponseSchema,
  GenerateTestsResponseSchema,
  ImportResponseSchema,
  TestCaseResponseSchema,
  TestRunDetailSchema,
  type ExportPlaywrightResponse,
  type TargetConfig,
  type TestCase,
  type TestRunDetail,
} from '@studio/contracts';
import express from 'express';
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { createApp } from '../apps/server/src/app.js';
import { createFallbackApp } from '../apps/server/src/fallback/fallback-app.js';
import { buildExecutionRegistry } from '../apps/server/src/modules/security/targets.js';
import { startTestServer, type TestServer } from '../apps/server/src/test-utils/start-test-server.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, '.generated', 'playwright-export');
const STUDIO_ERROR = '[studio:error]';
const chargeEnabled = process.argv.includes('--charge') && process.env['CHARGE_DEMO_ENABLED'] === 'true';

type Verdict = 'passed' | 'failed' | 'error' | 'skipped';
interface Row {
  caseId: string;
  w3: Verdict | 'missing';
  exported: Verdict | 'missing';
  match: boolean;
}
interface SuiteResult {
  name: string;
  environmentId: string;
  dataSource: string;
  tsc: { exitCode: number };
  playwright: { exitCode: number };
  parity: Row[];
  /** Hit counts are null when the target is not instrumented (the Charge suite): the run is then judged on the refusals alone. */
  negative: { allDeniedAndUnsent: boolean; verdicts: Verdict[]; hitsBefore: number | null; hitsAfter: number | null };
  ok: boolean;
}

const ReportSchema = z.object({ suites: z.array(z.unknown()) });
interface ReportSuite {
  specs?: { title: string; tests: { results: { status: string; errors?: { message?: string | undefined }[] | undefined }[] }[] }[] | undefined;
  suites?: ReportSuite[] | undefined;
}
const ReportSuiteSchema: z.ZodType<ReportSuite> = z.lazy(() =>
  z.object({
    specs: z.array(z.object({ title: z.string(), tests: z.array(z.object({ results: z.array(z.object({ status: z.string(), errors: z.array(z.object({ message: z.string().optional() })).optional() })) })) })).optional(),
    suites: z.array(ReportSuiteSchema).optional(),
  }),
);

const ansi = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');

function exec(command: string, args: string[], env: Record<string, string> = {}): Promise<{ exitCode: number; output: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: root, env: { ...process.env, FORCE_COLOR: '0', ...env } });
    let output = '';
    child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
    child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));
    child.on('error', reject);
    child.on('close', (code) => resolve({ exitCode: code ?? 1, output }));
  });
}

/** A stale report from an earlier spawn must never be read as this run's result. */
const clearReport = (): void => rmSync(join(outDir, 'report.json'), { force: true });

/** Playwright status to the W3 vocabulary: a `[studio:error]` throw is an error, any other failure is a failed case. */
function readVerdicts(): Map<string, { verdict: Verdict; firstError: string }> {
  const report = ReportSchema.parse(JSON.parse(readFileSync(join(outDir, 'report.json'), 'utf8')));
  const verdicts = new Map<string, { verdict: Verdict; firstError: string }>();
  const walk = (suite: ReportSuite): void => {
    for (const spec of suite.specs ?? []) {
      const caseId = /^(tcr?_[0-9a-f]{16})/.exec(spec.title)?.[1];
      const result = spec.tests[0]?.results.at(-1);
      if (caseId === undefined || result === undefined) continue;
      // Playwright prefixes a thrown Error's message with its name.
      const first = (result.errors?.[0]?.message ?? '').replace(ansi, '').replace(/^Error: /, '');
      const verdict: Verdict = result.status === 'passed' ? 'passed' : result.status === 'skipped' ? 'skipped' : first.startsWith(STUDIO_ERROR) ? 'error' : 'failed';
      verdicts.set(caseId, { verdict, firstError: first });
    }
    suite.suites?.forEach(walk);
  };
  report.suites.forEach((s) => walk(ReportSuiteSchema.parse(s)));
  return verdicts;
}

async function main(): Promise<number> {
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'tsconfig.json'), `${JSON.stringify({ extends: '../../tsconfig.json', include: ['*.spec.ts'] }, null, 2)}\n`);

  let hits = 0;
  // Requests that carry what playwright.export.config.ts injects through `use`: a suite that inherited it would show here.
  let inherited = 0;
  const counted = express();
  counted.use((req, _res, next) => {
    hits += 1;
    if (req.headers['x-export-config-leak'] !== undefined || String(req.headers['authorization'] ?? '').startsWith('Basic ')) inherited += 1;
    next();
  });
  counted.use(createFallbackApp());
  const servers: TestServer[] = [];
  try {
    const fallback = await startTestServer(counted);
    servers.push(fallback);
    const registry = buildExecutionRegistry({ chargeDemoEnabled: false }).map((t): TargetConfig => (t.id === 'charge-fallback' ? { ...t, origin: fallback.baseUrl } : t));
    const studio = await startTestServer(createApp({ config: { host: '127.0.0.1', port: 0, aiMode: 'disabled', chargeDemoEnabled: false }, registry, specSources: [] }));
    servers.push(studio);

    const results: SuiteResult[] = [];
    results.push(
      await suite({
        name: 'fallback',
        file: 'fallback.spec.ts',
        studio,
        environmentId: 'charge-fallback',
        specPath: join(root, 'fixtures', 'fallback', 'charge-like.openapi.json'),
        wanted: ['listStations'],
        countHits: () => hits,
        countInherited: () => inherited,
      }),
    );

    if (chargeEnabled) {
      const charge = await startTestServer(createApp({ config: { host: '127.0.0.1', port: 0, aiMode: 'disabled', chargeDemoEnabled: true }, specSources: [] }));
      servers.push(charge);
      results.push(
        await suite({
          name: 'charge-demo',
          file: 'charge.spec.ts',
          studio: charge,
          environmentId: 'charge-demo',
          specPath: join(root, 'docs', 'inputs', 'api', 'charge.openapi.json'),
          wanted: undefined,
          countHits: undefined,
        }),
      );
    } else {
      console.log("Charge suite: NOT EXECUTED (run `npm run test:export:charge` with CHARGE_DEMO_ENABLED=true)");
    }

    writeFileSync(join(outDir, 'results.json'), `${JSON.stringify({ chargeExecuted: chargeEnabled, suites: results }, null, 2)}\n`);
    const ok = results.every((r) => r.ok);
    console.log(ok ? 'export:test OK' : 'export:test FAILED');
    return ok ? 0 : 1;
  } finally {
    await Promise.all(servers.map((s) => s.close()));
  }
}

interface SuiteInput {
  name: string;
  file: string;
  studio: TestServer;
  environmentId: string;
  specPath: string;
  /** `originalOperationId`s to export; undefined picks up to 3 read-only operations that need no credential or review. */
  wanted: string[] | undefined;
  /** Number of requests the target has received; undefined when the target is not instrumented. */
  countHits: (() => number) | undefined;
  /** Requests that carried options injected by the user's Playwright config (must stay 0); undefined when not instrumented. */
  countInherited?: () => number;
}

const exportVerdictsOf = readVerdicts;

/**
 * Stored pass: one manual GET case and one case whose assertions were edited are created and approved through the API,
 * exported by `{id, revision}`, type-checked and executed, and compared with a stored W3 run of the same refs.
 */
async function storedSuite(
  input: SuiteInput,
  collectionId: string,
  source: TestCase,
  post: (path: string, body: unknown) => Promise<unknown>,
  verdictsOf: typeof readVerdicts,
): Promise<boolean> {
  console.log(`\n-- stored suite (${input.name}) --`);
  const base = `${input.studio.baseUrl}/api`;
  const create = async (name: string): Promise<{ id: string; revision: number }> =>
    TestCaseResponseSchema.parse(
      await post('/tests', {
        collectionId,
        operationId: source.operationId,
        category: 'positive',
        name,
        request: { environmentId: input.environmentId, pathParams: source.request.pathParams, queryParams: source.request.queryParams, headers: source.request.headers },
        authIntent: 'none',
        assertions: [{ type: 'status', expected: 200 }],
      }),
    ).testCase;
  const approve = async (c: { id: string; revision: number }): Promise<{ id: string; revision: number }> =>
    TestCaseResponseSchema.parse(await post(`/tests/${c.id}/approve`, { expectedRevision: c.revision })).testCase;

  const manual = await approve(await create('Stored manual case'));
  const created = await create('Stored edited case');
  const patched = await fetch(`${base}/tests/${created.id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ expectedRevision: created.revision, changes: { assertions: [{ type: 'status', expected: 200 }, { type: 'json-exists', path: '' }] } }),
  });
  if (!patched.ok) throw new Error(`PATCH /tests -> HTTP ${patched.status}`);
  const edited = await approve(TestCaseResponseSchema.parse(await patched.json()).testCase);
  const refs = [manual, edited].map((c) => ({ id: c.id, revision: c.revision }));

  const run: TestRunDetail = TestRunDetailSchema.parse(await post('/tests/run', { collectionId, environmentId: input.environmentId, refs, confirmedStateChanges: [] }));
  const exported: ExportPlaywrightResponse = ExportPlaywrightResponseSchema.parse(await post('/export/playwright', { collectionId, environmentId: input.environmentId, refs }));
  const file = `stored-${input.file}`;
  writeFileSync(join(outDir, file), exported.source);
  const w3 = new Map(run.results.map((r) => [r.caseRef?.id ?? r.testCaseId, r.verdict]));

  const tsc = await exec('npx', ['tsc', '-p', join('.generated', 'playwright-export', 'tsconfig.json')]);
  console.log(`tsc: exit ${tsc.exitCode}${tsc.output.trim() === '' ? ' (no diagnostics)' : `\n${tsc.output.trim()}`}`);
  clearReport();
  const executed = await exec('npx', ['playwright', 'test', '-c', 'playwright.export.config.ts', file], { STUDIO_ENVIRONMENT_ID: input.environmentId });
  console.log(executed.output.trim());
  const verdicts = verdictsOf();
  const rows = refs.map((r) => ({ caseId: r.id, w3: w3.get(r.id) ?? 'missing', exported: verdicts.get(r.id)?.verdict ?? 'missing' }));
  for (const row of rows) console.log(`${row.caseId.padEnd(22)} | W3 ${row.w3.padEnd(7)} | export ${row.exported.padEnd(7)} | ${row.w3 === row.exported ? 'yes' : 'NO'}`);
  const matched = rows.every((r) => r.w3 === r.exported && r.w3 === 'passed');
  console.log(`stored parity: ${matched ? 'held' : 'FAILED'}`);
  return tsc.exitCode === 0 && matched;
}

async function suite(input: SuiteInput): Promise<SuiteResult> {
  const post = async (path: string, body: unknown): Promise<unknown> => {
    const res = await fetch(`${input.studio.baseUrl}/api${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const json: unknown = await res.json();
    if (!res.ok) throw new Error(`${path} -> HTTP ${res.status} ${JSON.stringify(json)}`);
    return json;
  };
  console.log(`\n== ${input.name} (${input.environmentId}) ==`);
  const imported = ImportResponseSchema.parse(await post('/openapi/import', { source: 'file', filename: `${input.name}.json`, content: readFileSync(input.specPath, 'utf8') }));
  const collectionId = imported.collection.id;
  const candidates = imported.collection.operations.filter((o) =>
    input.wanted === undefined
      ? o.method === 'GET' && !o.requiresAuth && !o.path.includes('{')
      : input.wanted.includes(o.originalOperationId ?? ''),
  );
  const cases: TestCase[] = [];
  for (const operation of candidates) {
    const generated = GenerateTestsResponseSchema.parse(await post('/tests/generate', { collectionId, operationId: operation.id, categories: ['positive'], environmentId: input.environmentId }));
    const positive = generated.cases.find((c) => !c.requiresReview && c.assertions.length > 0);
    if (positive !== undefined) cases.push(positive);
    if (input.wanted === undefined && cases.length === 3) break;
  }
  if (cases.length === 0) throw new Error(`${input.name}: no exportable positive case found`);

  const body = { collectionId, environmentId: input.environmentId, cases: cases.map((c) => ({ ...c, reviewed: false })), includeIntentionalFailure: true };
  const run: TestRunDetail = TestRunDetailSchema.parse(await post('/tests/run', body));
  const exported: ExportPlaywrightResponse = ExportPlaywrightResponseSchema.parse(await post('/export/playwright', body));
  writeFileSync(join(outDir, input.file), exported.source);
  const w3 = new Map(run.results.map((r) => [r.testCaseId, r.verdict]));
  writeFileSync(join(outDir, `w3-verdicts.${input.name}.json`), `${JSON.stringify(Object.fromEntries(w3), null, 2)}\n`);
  for (const warning of exported.warnings) console.log(`warning: ${warning}`);

  const tsc = await exec('npx', ['tsc', '-p', join('.generated', 'playwright-export', 'tsconfig.json')]);
  console.log(`tsc: exit ${tsc.exitCode}${tsc.output.trim() === '' ? ' (no diagnostics)' : `\n${tsc.output.trim()}`}`);

  const playwrightArgs = ['playwright', 'test', '-c', 'playwright.export.config.ts', input.file];
  clearReport();
  const executed = await exec('npx', playwrightArgs, { STUDIO_ENVIRONMENT_ID: input.environmentId });
  console.log(executed.output.trim());
  const exportVerdicts = readVerdicts();
  const parity: Row[] = [...w3.keys()].map((caseId) => {
    const w3Verdict = w3.get(caseId) ?? 'missing';
    const exportVerdict = exportVerdicts.get(caseId)?.verdict ?? 'missing';
    return { caseId, w3: w3Verdict, exported: exportVerdict, match: w3Verdict === exportVerdict };
  });
  console.log('caseId               | W3      | export  | match');
  for (const row of parity) console.log(`${row.caseId.padEnd(20)} | ${row.w3.padEnd(7)} | ${row.exported.padEnd(7)} | ${row.match ? 'yes' : 'NO'}`);

  const hitsBefore = input.countHits?.() ?? null;
  clearReport();
  const refused = await exec('npx', playwrightArgs, { STUDIO_ENVIRONMENT_ID: 'not-approved' });
  const refusedEntries = [...readVerdicts().values()];
  const refusedVerdicts = refusedEntries.map((e) => e.verdict);
  const hitsAfter = input.countHits?.() ?? null;
  // Every case must end as the environment refusal; one matching entry among other errors is not enough.
  const denied = refusedEntries.length === w3.size && refusedEntries.every((e) => e.verdict === 'error' && e.firstError.startsWith(`${STUDIO_ERROR} DESTINATION_DENIED`));
  const unsent = hitsBefore === null || hitsAfter === null ? true : hitsAfter === hitsBefore;
  const negative = { allDeniedAndUnsent: denied && unsent, verdicts: refusedVerdicts, hitsBefore, hitsAfter };
  const sent = hitsBefore === null || hitsAfter === null ? 'not measured' : String(hitsAfter - hitsBefore);
  console.log(`negative run (STUDIO_ENVIRONMENT_ID=not-approved): playwright exit ${refused.exitCode}, verdicts ${refusedVerdicts.join(',')}, requests sent ${sent}, ${negative.allDeniedAndUnsent ? 'held' : 'FAILED'}`);

  // A suite that executed nothing (all skipped, all errors) would match W3 on both sides, so demand real coverage.
  const covered = parity.length > 0 && exportVerdicts.size === w3.size;
  const sawPair = (verdict: Verdict): boolean => parity.some((r) => r.w3 === verdict && r.exported === verdict);
  const fallbackShape = input.name !== 'fallback' || (sawPair('passed') && sawPair('failed'));
  if (!covered || !fallbackShape) console.log(`parity coverage FAILED: ${exportVerdicts.size} exported verdicts for ${w3.size} W3 results${fallbackShape ? '' : ', and the fallback suite needs a passed/passed and a failed/failed row'}`);

  const inheritedCount = input.countInherited?.() ?? null;
  if (inheritedCount !== null) console.log(`requests that carried the Playwright config's use options (must be 0): ${inheritedCount}`);
  const isolated = inheritedCount === null || inheritedCount === 0;

  const storedPass = await storedSuite(input, collectionId, cases[0] as TestCase, post, exportVerdictsOf);
  const ok = tsc.exitCode === 0 && isolated && covered && fallbackShape && parity.every((r) => r.match) && negative.allDeniedAndUnsent && storedPass;
  return {
    name: input.name,
    environmentId: input.environmentId,
    dataSource: exported.dataSource,
    tsc: { exitCode: tsc.exitCode },
    playwright: { exitCode: executed.exitCode },
    parity,
    negative,
    ok,
  };
}

process.exitCode = await main();
