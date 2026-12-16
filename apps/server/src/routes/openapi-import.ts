import { ImportRequestSchema, ImportResponseSchema } from '@studio/contracts';
import express, { Router } from 'express';
import { AppError } from '../http/errors.js';
import type { CollectionStore } from '../modules/collections/store.js';
import type { createOpenApiImporter } from '../modules/openapi-import/index.js';

export interface OpenApiImportDeps {
  importer: ReturnType<typeof createOpenApiImporter>;
  collections: CollectionStore;
}

/** The body limit is 3 MB at the route; the 1 MiB content limit is enforced by the import pipeline. */
export function createOpenApiImportRouter(deps: OpenApiImportDeps): Router {
  const router = Router();
  router.post('/openapi/import', express.json({ limit: '3mb' }), async (req, res) => {
    const parsed = ImportRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(
        400,
        'VALIDATION_FAILED',
        'Invalid import request',
        parsed.error.issues.slice(0, 20).map((i) => ({ path: i.path.join('.'), message: i.message })),
      );
    }
    const imported = await deps.importer.importSpec(parsed.data);
    const response = ImportResponseSchema.parse({ collection: imported.collection, warnings: imported.warnings });
    deps.collections.save(response.collection);
    res.status(201).json(response);
  });
  return router;
}
