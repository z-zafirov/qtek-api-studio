import type { ApiCollection, ApiOperation, GenerateTestsResponse } from '@studio/contracts';

export const param = (name: string, location: 'path' | 'query' | 'header', over: Record<string, unknown> = {}) => ({
  name,
  in: location,
  required: false,
  deprecated: false,
  serialization: { style: location === 'query' ? 'form' : 'simple', explode: false, supported: true },
  ...over,
});

export const getStation: ApiOperation = {
  id: 'getStation',
  method: 'GET',
  path: '/fallback/v1/stations/{stationId}',
  tags: ['stations'],
  deprecated: false,
  security: [],
  requiresAuth: false,
  parameters: [param('stationId', 'path', { required: true, description: 'Station identifier', example: 'fallback-station-001' })],
  responses: {},
};

export const listSessions: ApiOperation = {
  id: 'listSessions',
  method: 'GET',
  path: '/fallback/v1/sessions',
  tags: [],
  deprecated: false,
  security: [{ schemes: [{ name: 'HTTPBearer', scopes: [] }] }],
  requiresAuth: true,
  parameters: [],
  responses: {},
};

export const fixtureCollection: ApiCollection = {
  id: 'col_1',
  title: 'FALLBACK Charge-like',
  version: '0.0.0-fallback',
  openapiVersion: '3.0.3',
  provenance: { kind: 'file', dataClass: 'synthetic', importedAt: '2026-12-16T00:00:00.000Z' },
  declaredServers: [],
  tags: [],
  securitySchemes: [],
  operations: [getStation, listSessions],
};

export const generateResponse: GenerateTestsResponse = {
  collectionId: 'col_1',
  operationId: 'getStation',
  environmentId: 'charge-fallback',
  dataClass: 'synthetic',
  cases: [
    {
      id: 'tc_0123456789abcdef',
      operationId: 'getStation',
      category: 'positive',
      request: { operationId: 'getStation', environmentId: 'charge-fallback', pathParams: { stationId: '' }, queryParams: {}, headers: {} },
      assertions: [
        { type: 'status', expected: 200 },
        { type: 'schema', schema: { type: 'object' }, dialect: 'openapi-3.0' },
      ],
      requiresReview: true,
      rationale: 'positive baseline; needs review: required path.stationId has no example, default or enum value',
    },
    {
      id: 'tc_fedcba9876543210',
      operationId: 'getStation',
      category: 'negative',
      request: { operationId: 'getStation', environmentId: 'charge-fallback', pathParams: { stationId: 'a' }, queryParams: { page_size: '101' }, headers: {} },
      assertions: [],
      requiresReview: false,
      rationale: 'page_size above maximum 100',
    },
  ],
  warnings: [{ code: 'synthetic-pairwise', message: 'operation getStation has 0 bounded documented factors; showing labelled synthetic fixture, not a Charge schema' }],
  pairwise: {
    source: 'synthetic-fixture',
    label: 'FALLBACK — synthetic pairwise demo (A/B/C over {0,1}); NOT a Charge schema',
    factors: ['A', 'B', 'C'].map((name) => ({ name, values: ['0', '1'] })),
    rows: [
      ['0', '0', '0'],
      ['0', '1', '1'],
      ['1', '0', '1'],
      ['1', '1', '0'],
    ],
    required: 12,
    covered: 12,
    missing: [],
  },
  truncated: false,
};
