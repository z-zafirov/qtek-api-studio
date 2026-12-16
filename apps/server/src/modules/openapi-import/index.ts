import type { ApiCollection, CollectionProvenance, ImportRequest, ImportResponse, TargetConfig } from '@studio/contracts';
import { AppError } from '../../http/errors.js';
import { generateCollection } from '../collections/generate.js';
import { outboundRequest, type OutboundOptions } from '../security/outbound-http.js';
import { evaluateDestination } from '../security/target-policy.js';
import { extractSpecReference, findInitializerScript } from './discovery.js';
import { parseSpecText } from './parse.js';
import { OPENAPI_IMPORT_POLICY, findExternalRefs } from './policy.js';
import { validateSpec } from './validate.js';

export { OPENAPI_IMPORT_POLICY, findExternalRefs };

const HTML_LIMIT = 512 * 1024;
const SCRIPT_LIMIT = 64 * 1024;

export interface OpenApiImporterDeps {
  specSources: readonly TargetConfig[];
  outbound: OutboundOptions;
  now: () => Date;
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

export function createOpenApiImporter(deps: OpenApiImporterDeps): { importSpec(req: ImportRequest): Promise<ImportResponse> } {
  interface Fetched {
    text: string;
    contentType: string;
    target: TargetConfig;
    url: URL;
  }

  async function fetchText(rawUrl: string, limit: number): Promise<Fetched> {
    const decision = evaluateDestination(rawUrl, 'GET', deps.specSources);
    if (!decision.allowed) {
      throw new AppError(403, 'DESTINATION_DENIED', 'URL is not an approved specification source. Use an approved URL or upload the file.', [
        { path: 'url', message: decision.reason },
      ]);
    }
    const target = deps.specSources.find((t) => t.id === decision.targetId) as TargetConfig;
    const url = new URL(rawUrl);
    const result = await outboundRequest(
      { url, method: 'GET', headers: { accept: 'application/json, application/yaml, text/html;q=0.8, */*;q=0.5' }, target },
      { ...deps.outbound, maxResponseBytes: Math.min(limit, deps.outbound.maxResponseBytes) },
    );
    if (result.kind === 'error') {
      if (result.code === 'RESPONSE_TOO_LARGE') throw new AppError(413, 'PAYLOAD_TOO_LARGE', 'Fetched document exceeds the size limit');
      if (result.code === 'ADDRESS_BLOCKED') {
        throw new AppError(403, 'DESTINATION_DENIED', 'URL is not an approved specification source. Use an approved URL or upload the file.', [
          { path: 'url', message: 'ADDRESS_BLOCKED' },
        ]);
      }
      throw new AppError(502, 'UPSTREAM_FETCH_FAILED', `Spec fetch failed: ${result.code}`);
    }
    if (result.status >= 300 && result.status < 400) {
      throw new AppError(502, 'UPSTREAM_FETCH_FAILED', `Spec fetch returned redirect ${result.status}; redirects are not followed — use the final URL`);
    }
    if (result.status < 200 || result.status >= 300) {
      throw new AppError(502, 'UPSTREAM_FETCH_FAILED', `Spec fetch failed: HTTP ${result.status}`);
    }
    return {
      text: result.body.toString('utf8'),
      contentType: String(result.headers['content-type'] ?? ''),
      target,
      url,
    };
  }

  function dataClassOf(target: TargetConfig): CollectionProvenance['dataClass'] {
    return target.verification === 'synthetic-fallback' ? 'synthetic' : 'live';
  }

  async function build(
    text: string,
    provenance: Omit<CollectionProvenance, 'importedAt'>,
  ): Promise<ImportResponse> {
    const raw = parseSpecText(text, 'auto');
    const { doc, openapiVersion } = await validateSpec(raw);
    const { collection, warnings } = generateCollection(doc, {
      provenance: { ...provenance, importedAt: deps.now().toISOString() },
      openapiVersion,
      idSeed: canonicalJson(raw),
    });
    return { collection: collection satisfies ApiCollection, warnings };
  }

  async function discover(pageUrl: string): Promise<{ specUrl: string; target: TargetConfig }> {
    const page = await fetchText(pageUrl, HTML_LIMIT);
    let ref = extractSpecReference(page.text, page.url);
    if (ref === null) {
      const script = findInitializerScript(page.text, page.url);
      if (script !== null) {
        const fetched = await fetchText(script.href, SCRIPT_LIMIT);
        ref = extractSpecReference(fetched.text, page.url);
      }
    }
    if (ref === null) {
      throw new AppError(
        422,
        'SPEC_DISCOVERY_FAILED',
        'No statically declared OpenAPI URL found in the Swagger UI page. Provide the direct OpenAPI JSON/YAML URL or upload the file.',
      );
    }
    return { specUrl: ref.href, target: page.target };
  }

  return {
    async importSpec(req) {
      if (req.source === 'file') {
        return build(req.content, { kind: 'file', dataClass: 'local-file', filename: req.filename });
      }
      if (req.source === 'spec-url') {
        const fetched = await fetchText(req.url, OPENAPI_IMPORT_POLICY.maxBytes);
        if (/html/i.test(fetched.contentType) || fetched.text.trimStart().startsWith('<')) {
          throw new AppError(400, 'SPEC_INVALID', 'Received HTML; use the Swagger UI URL option');
        }
        return build(fetched.text, { kind: 'spec-url', dataClass: dataClassOf(fetched.target), sourceUrl: req.url, specUrl: fetched.url.href });
      }
      const found = await discover(req.url);
      const fetched = await fetchText(found.specUrl, OPENAPI_IMPORT_POLICY.maxBytes);
      if (/html/i.test(fetched.contentType)) throw new AppError(400, 'SPEC_INVALID', 'The referenced specification is an HTML page');
      return build(fetched.text, {
        kind: 'swagger-ui-url',
        dataClass: dataClassOf(fetched.target),
        sourceUrl: req.url,
        specUrl: fetched.url.href,
      });
    },
  };
}
