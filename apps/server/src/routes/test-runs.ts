import {
  PreflightRequestSchema,
  PreflightResponseSchema,
  RunIdSchema,
  RunListResponseSchema,
  RunStoredTestsRequestSchema,
  RunTestsRequestSchema,
  TestRunDetailSchema,
  type PreflightRequest,
  type PreflightResponse,
} from '@studio/contracts';
import express, { Router } from 'express';
import type { ZodError } from 'zod';
import { AppError } from '../http/errors.js';
import type { TestRunner } from '../modules/test-runs/index.js';

function invalid(what: string, error: ZodError): AppError {
  return new AppError(
    400,
    'VALIDATION_FAILED',
    `Invalid ${what}`,
    error.issues.slice(0, 20).map((i) => ({ path: i.path.join('.'), message: i.message })),
  );
}

export function createTestRunsRouter(deps: { runner: TestRunner; preflight?: (req: PreflightRequest) => PreflightResponse }): Router {
  const router = Router();
  // 1000 refs exceed the global 100 kb parser, so these routes carry their own 1 MB parser (mounted before the global one).
  const json = express.json({ limit: '1mb' });
  router.post('/tests/run', json, async (req, res) => {
    // The union would report both members' issues; pick the member by shape so the error names the real problem.
    const stored = typeof req.body === 'object' && req.body !== null && 'refs' in req.body;
    const parsed = stored ? RunStoredTestsRequestSchema.safeParse(req.body) : RunTestsRequestSchema.safeParse(req.body);
    if (!parsed.success) throw invalid('test run request', parsed.error);
    const run = 'refs' in parsed.data ? await deps.runner.startStoredRun(parsed.data) : await deps.runner.startTestRun(parsed.data);
    res.status(201).json(TestRunDetailSchema.parse(run));
  });
  router.post('/tests/preflight', json, (req, res) => {
    const parsed = PreflightRequestSchema.safeParse(req.body);
    if (!parsed.success) throw invalid('preflight request', parsed.error);
    if (deps.preflight === undefined) throw new AppError(404, 'NOT_FOUND', 'Preflight is not available');
    res.json(PreflightResponseSchema.parse(deps.preflight(parsed.data)));
  });
  router.get('/runs', (_req, res) => {
    res.json(RunListResponseSchema.parse({ runs: deps.runner.listRuns(), storage: 'in-memory' }));
  });
  router.get('/runs/:id', (req, res) => {
    const id = RunIdSchema.safeParse(req.params['id']);
    const run = id.success ? deps.runner.getRun(id.data) : undefined;
    if (run === undefined) throw new AppError(404, 'NOT_FOUND', 'Run not found');
    res.json(TestRunDetailSchema.parse(run));
  });
  return router;
}
