import type { ApiCollection, ApiOperation } from '@studio/contracts';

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
