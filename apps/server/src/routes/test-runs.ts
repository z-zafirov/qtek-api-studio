import { RunIdSchema, RunListResponseSchema, RunTestsRequestSchema, TestRunDetailSchema } from '@studio/contracts';
import express, { Router } from 'express';
import { AppError } from '../http/errors.js';
import type { TestRunner } from '../modules/test-runs/index.js';

export function createTestRunsRouter(deps: { runner: TestRunner }): Router {
  const router = Router();
  // Schema assertions inflate the body, so the route carries its own 1 MB parser (mounted before the global 100 kb one).
  router.post('/tests/run', express.json({ limit: '1mb' }), async (req, res) => {
    const parsed = RunTestsRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(
        400,
        'VALIDATION_FAILED',
        'Invalid test run request',
        parsed.error.issues.slice(0, 20).map((i) => ({ path: i.path.join('.'), message: i.message })),
      );
    }
    const run = await deps.runner.startTestRun(parsed.data);
    res.status(201).json(TestRunDetailSchema.parse(run));
  });
  router.get('/runs', (_req, res) => {
    const runs = deps.runner.listRuns().map((r) => ({
      id: r.id,
      status: r.status,
      collectionId: r.collectionId,
      environmentId: r.environmentId,
      startedAt: r.startedAt,
      finishedAt: r.finishedAt,
      passed: r.passed,
      failed: r.failed,
      errors: r.errors,
      skipped: r.skipped,
    }));
    res.json(RunListResponseSchema.parse({ runs }));
  });
  router.get('/runs/:id', (req, res) => {
    const id = RunIdSchema.safeParse(req.params['id']);
    const run = id.success ? deps.runner.getRun(id.data) : undefined;
    if (run === undefined) throw new AppError(404, 'NOT_FOUND', 'Run not found');
    res.json(TestRunDetailSchema.parse(run));
  });
  return router;
}
