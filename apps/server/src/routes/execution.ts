import { ExecuteRequestSchema, ExecutionResultSchema } from '@studio/contracts';
import { Router } from 'express';
import { AppError } from '../http/errors.js';
import type { RequestExecutor } from '../modules/execution/index.js';

export function createExecutionRouter(deps: { executor: RequestExecutor }): Router {
  const router = Router();
  router.post('/requests/execute', async (req, res) => {
    const parsed = ExecuteRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(
        400,
        'VALIDATION_FAILED',
        'Invalid execute request',
        parsed.error.issues.slice(0, 20).map((i) => ({ path: i.path.join('.'), message: i.message })),
      );
    }
    const result = await deps.executor.execute(parsed.data);
    res.json(ExecutionResultSchema.parse(result));
  });
  return router;
}
