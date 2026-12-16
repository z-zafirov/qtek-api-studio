import { AiAssistRequestSchema } from '@studio/contracts';
import { Router } from 'express';
import { AppError } from '../http/errors.js';
import type { AiService } from '../modules/ai/index.js';

export function createAiRouter({ ai }: { ai: AiService }): Router {
  const router = Router();
  const parse = (body: unknown) => {
    const parsed = AiAssistRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError(
        400,
        'VALIDATION_FAILED',
        'Invalid AI request',
        parsed.error.issues.slice(0, 20).map((i) => ({ path: i.path.join('.'), message: i.code === 'unrecognized_keys' ? 'Unrecognized key' : i.message })),
      );
    }
    return parsed.data;
  };
  router.get('/ai/status', (_req, res) => {
    res.json(ai.status());
  });
  router.post('/ai/context', (req, res) => {
    res.json(ai.preview(parse(req.body)));
  });
  router.post('/ai/assist', async (req, res) => {
    res.json(await ai.assist(parse(req.body)));
  });
  return router;
}
