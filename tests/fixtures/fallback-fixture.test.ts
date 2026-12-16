import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadSyntheticPairwiseFixture } from '../../apps/server/src/modules/test-design/synthetic-fixture.js';
import { findExternalRefs } from '../../apps/server/src/modules/openapi-import/index.js';
import { evaluateDestination } from '../../apps/server/src/modules/security/target-policy.js';
import { TARGET_REGISTRY } from '../../apps/server/src/modules/security/targets.js';

const dir = join(process.cwd(), 'fixtures', 'fallback');
const spec = JSON.parse(readFileSync(join(dir, 'charge-like.openapi.json'), 'utf8')) as {
  openapi: string;
  info: { title: string };
  'x-fixture': { kind: string; verified: boolean };
  servers: { url: string }[];
  paths: Record<string, unknown>;
};

function allFiles(root: string): string[] {
  return readdirSync(root).flatMap((n) => {
    const p = join(root, n);
    return statSync(p).isDirectory() ? allFiles(p) : [p];
  });
}

describe('FALLBACK fixture', () => {
  it('is a labelled synthetic OpenAPI 3 document', () => {
    expect(spec.openapi.startsWith('3.')).toBe(true);
    expect(spec.info.title).toContain('FALLBACK');
    expect(spec['x-fixture']).toEqual({ kind: 'synthetic-fallback', verified: false });
  });
  it('targets the allowed fallback origin', () => {
    const fallback = TARGET_REGISTRY.find((t) => t.id === 'charge-fallback');
    expect(spec.servers[0]?.url).toBe(fallback?.origin);
    expect(evaluateDestination(`${spec.servers[0]?.url}/fallback/v1/stations`, 'GET').allowed).toBe(true);
  });
  it('only uses /fallback/ paths and no external refs', () => {
    for (const path of Object.keys(spec.paths)) expect(path.startsWith('/fallback/')).toBe(true);
    expect(findExternalRefs(spec)).toEqual([]);
  });
  it('never mentions qacraft', () => {
    for (const file of allFiles(dir)) expect(readFileSync(file, 'utf8').toLowerCase(), file).not.toContain('qacraft');
  });
  it('has fictional data records', () => {
    for (const name of ['stations.json', 'sessions.json']) {
      const rows = JSON.parse(readFileSync(join(dir, 'data', name), 'utf8')) as { id: string }[];
      expect(rows.length).toBeGreaterThan(0);
      for (const row of rows) expect(row.id.startsWith('fallback-')).toBe(true);
    }
  });
  it('has a labelled synthetic pairwise fixture over A/B/C', () => {
    const raw = JSON.parse(readFileSync(join(dir, 'pairwise-synthetic.json'), 'utf8')) as {
      label: string;
      'x-fixture': unknown;
      factors: { name: string; values: string[] }[];
    };
    expect(raw.label).toContain('FALLBACK');
    expect(raw['x-fixture']).toEqual({ kind: 'synthetic-fallback', verified: false });
    expect(raw.factors).toEqual(['A', 'B', 'C'].map((name) => ({ name, values: ['0', '1'] })));
    expect(loadSyntheticPairwiseFixture().factors).toEqual(raw.factors);
  });
  it('has a labelled auth/CRUD spec on the fallback origin with local refs only', () => {
    const auth = JSON.parse(readFileSync(join(dir, 'auth-crud.openapi.json'), 'utf8')) as typeof spec;
    expect(auth.info.title.startsWith('FALLBACK')).toBe(true);
    expect(auth['x-fixture']).toEqual({ kind: 'synthetic-fallback', verified: false });
    expect(auth.servers[0]?.url).toBe(spec.servers[0]?.url);
    for (const path of Object.keys(auth.paths)) expect(path.startsWith('/fallback/')).toBe(true);
    expect(findExternalRefs(auth)).toEqual([]);
  });
});
