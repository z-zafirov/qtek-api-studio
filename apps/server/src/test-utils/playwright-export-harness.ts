import { createRequire } from 'node:module';
import { request } from 'playwright-core';
import ts from 'typescript';

export interface HarnessResult {
  title: string;
  skipped: boolean;
  verdict: 'passed' | 'failed' | 'error' | 'skipped';
  /** Failure messages (and the error message for a throw). */
  messages: string[];
  /** Every `expect.soft` call, in order, passed or not. */
  outcomes: { passed: boolean; message: string }[];
}

interface Collected {
  title: string;
  skipped: boolean;
  body: () => Promise<void> | void;
}

const nodeRequire = createRequire(import.meta.url);
const STUDIO_ERROR = '[studio:error]';

/**
 * Test-only. Transpiles a generated suite and runs it in this process against real Playwright HTTP (`request`),
 * with a stand-in `test`/`expect`. The generator itself never evaluates anything.
 * Verdicts follow the export's rule: a `[studio:error]` throw is an error, any other failure is failed.
 */
export async function runGeneratedSuite(source: string, env: Record<string, string>): Promise<HarnessResult[]> {
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;

  const collected: Collected[] = [];
  const test = Object.assign((title: string, body: Collected['body']) => void collected.push({ title, skipped: false, body }), {
    skip: (title: string, body: Collected['body']) => void collected.push({ title, skipped: true, body }),
    use: () => undefined,
  });
  let outcomes: HarnessResult['outcomes'] = [];
  const expect = {
    soft: (value: unknown, message: string) => ({
      toBe: (expected: unknown) => {
        outcomes.push({ passed: Object.is(value, expected), message });
      },
    }),
  };
  const fakeRequire = (id: string): unknown => (id === '@playwright/test' ? { test, expect, request } : nodeRequire(id));
  const module = { exports: {} as Record<string, unknown> };
  new Function('require', 'exports', 'module', 'process', js)(fakeRequire, module.exports, module, { env });

  const results: HarnessResult[] = [];
  for (const item of collected) {
    if (item.skipped) {
      results.push({ title: item.title, skipped: true, verdict: 'skipped', messages: [], outcomes: [] });
      continue;
    }
    outcomes = [];
    try {
      await item.body();
      const failed = outcomes.filter((o) => !o.passed);
      results.push({ title: item.title, skipped: false, verdict: failed.length === 0 ? 'passed' : 'failed', messages: failed.map((o) => o.message), outcomes });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      results.push({ title: item.title, skipped: false, verdict: message.startsWith(STUDIO_ERROR) ? 'error' : 'failed', messages: [message], outcomes });
    }
  }
  return results;
}
