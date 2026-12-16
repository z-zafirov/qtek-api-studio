import {
  TestCaseDeleteResponseSchema,
  TestCaseDraftSchema,
  TestCaseListQuerySchema,
  TestCaseListResponseSchema,
  TestCaseRecordIdSchema,
  TestCaseResponseSchema,
  TestCaseRevisionRequestSchema,
  TestCaseUpdateRequestSchema,
  TestCaseValidateResponseSchema,
} from '@studio/contracts';
import express, { Router } from 'express';
import type { ZodError } from 'zod';
import { AppError } from '../http/errors.js';
import type { TestCaseService } from '../modules/test-cases/index.js';

function invalid(what: string, error: ZodError): AppError {
  return new AppError(
    400,
    'VALIDATION_FAILED',
    `Invalid ${what}`,
    error.issues.slice(0, 20).map((i) => ({ path: i.path.join('.'), message: i.message })),
  );
}

/** Ids that are not `tcr_…` never name a case, so they are 404 rather than 400. */
function caseId(raw: string | undefined): string {
  const id = TestCaseRecordIdSchema.safeParse(raw);
  if (!id.success) throw new AppError(404, 'NOT_FOUND', 'Test case not found');
  return id.data;
}

export function createTestCasesRouter(deps: { testCases: TestCaseService }): Router {
  const router = Router();
  const { testCases } = deps;
  // A stored case carries a body up to 64 KB plus assertions, so the router has its own 1 MB parser (mounted before the global one).
  const json = express.json({ limit: '1mb' });

  router.get('/tests', (req, res) => {
    const query = TestCaseListQuerySchema.safeParse(req.query);
    if (!query.success) throw invalid('test case query', query.error);
    res.json(TestCaseListResponseSchema.parse(testCases.list(query.data)));
  });

  router.post('/tests', json, (req, res) => {
    const draft = TestCaseDraftSchema.safeParse(req.body);
    if (!draft.success) throw invalid('test case', draft.error);
    res.status(201).json(TestCaseResponseSchema.parse({ testCase: testCases.create(draft.data) }));
  });

  router.post('/tests/validate', json, (req, res) => {
    const draft = TestCaseDraftSchema.safeParse(req.body);
    if (!draft.success) throw invalid('test case', draft.error);
    res.json(TestCaseValidateResponseSchema.parse({ validation: testCases.validate(draft.data) }));
  });

  router.get('/tests/:id', (req, res) => {
    res.json(TestCaseResponseSchema.parse({ testCase: testCases.get(caseId(req.params['id'])) }));
  });

  router.patch('/tests/:id', json, (req, res) => {
    const id = caseId(req.params['id']);
    const body = TestCaseUpdateRequestSchema.safeParse(req.body);
    if (!body.success) throw invalid('test case update', body.error);
    res.json(TestCaseResponseSchema.parse({ testCase: testCases.update(id, body.data) }));
  });

  router.delete('/tests/:id', (req, res) => {
    const id = caseId(req.params['id']);
    const raw = req.query['expectedRevision'];
    const revision = typeof raw === 'string' && /^\d{1,9}$/.test(raw) ? Number(raw) : 0;
    if (revision < 1) {
      throw new AppError(400, 'VALIDATION_FAILED', 'Invalid test case delete', [
        { path: 'expectedRevision', message: 'expectedRevision must be a positive integer' },
      ]);
    }
    res.json(TestCaseDeleteResponseSchema.parse(testCases.remove(id, revision)));
  });

  const revisionAction = (
    name: 'duplicate' | 'approve' | 'reset',
    status: number,
    run: (id: string, req: { expectedRevision: number }) => ReturnType<TestCaseService['approve']>,
  ): void => {
    router.post(`/tests/:id/${name}`, json, (req, res) => {
      const id = caseId(req.params['id']);
      const body = TestCaseRevisionRequestSchema.safeParse(req.body);
      if (!body.success) throw invalid(`test case ${name} request`, body.error);
      res.status(status).json(TestCaseResponseSchema.parse({ testCase: run(id, body.data) }));
    });
  };
  revisionAction('duplicate', 201, (id, body) => testCases.duplicate(id, body));
  revisionAction('approve', 200, (id, body) => testCases.approve(id, body));
  revisionAction('reset', 200, (id, body) => testCases.resetToGenerated(id, body));

  return router;
}
