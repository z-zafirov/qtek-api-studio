import { z } from 'zod';
import { ApiOperationSchema, SecurityRequirementSchema, SecuritySchemeSummarySchema } from './domain.js';

export const CollectionProvenanceSchema = z.object({
  kind: z.enum(['file', 'spec-url', 'swagger-ui-url']),
  dataClass: z.enum(['live', 'synthetic', 'local-file']),
  filename: z.string().optional(),
  sourceUrl: z.string().optional(),
  specUrl: z.string().optional(),
  importedAt: z.iso.datetime(),
});
export type CollectionProvenance = z.infer<typeof CollectionProvenanceSchema>;

export const ApiCollectionSchema = z.object({
  id: z.string(),
  title: z.string(),
  version: z.string(),
  openapiVersion: z.string(),
  description: z.string().optional(),
  provenance: CollectionProvenanceSchema,
  /** Informational only: `servers` never authorizes a destination. */
  declaredServers: z.array(z.object({ url: z.string(), description: z.string().optional() })),
  tags: z.array(z.object({ name: z.string(), description: z.string().optional() })),
  securitySchemes: z.array(SecuritySchemeSummarySchema),
  globalSecurity: z.array(SecurityRequirementSchema).default([]),
  operations: z.array(ApiOperationSchema),
});
export type ApiCollection = z.infer<typeof ApiCollectionSchema>;

export const CollectionSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  version: z.string(),
  openapiVersion: z.string(),
  operationCount: z.number().int().nonnegative(),
  provenance: CollectionProvenanceSchema,
});
export type CollectionSummary = z.infer<typeof CollectionSummarySchema>;

export const CollectionListResponseSchema = z.object({ collections: z.array(CollectionSummarySchema) }).strict();
export type CollectionListResponse = z.infer<typeof CollectionListResponseSchema>;

export const ImportRequestSchema = z.discriminatedUnion('source', [
  z.object({ source: z.literal('file'), filename: z.string().min(1).max(255), content: z.string() }).strict(),
  z.object({ source: z.literal('spec-url'), url: z.string().max(2048) }).strict(),
  z.object({ source: z.literal('swagger-ui-url'), url: z.string().max(2048) }).strict(),
]);
export type ImportRequest = z.infer<typeof ImportRequestSchema>;

export const ImportResponseSchema = z.object({ collection: ApiCollectionSchema, warnings: z.array(z.string()) }).strict();
export type ImportResponse = z.infer<typeof ImportResponseSchema>;
