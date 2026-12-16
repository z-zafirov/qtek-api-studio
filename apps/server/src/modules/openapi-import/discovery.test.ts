import { describe, expect, it } from 'vitest';
import { extractSpecReference, findInitializerScript } from './discovery.js';

const page = new URL('https://charge-api.qacraft.org/docs');
const fastapi = `<!DOCTYPE html><html><head><title>Docs</title></head><body><div id="swagger-ui"></div>
<script src="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
<script>const ui = SwaggerUIBundle({
    url: '/openapi.json',
    "dom_id": "#swagger-ui",
    presets: [SwaggerUIBundle.presets.apis],
    layout: "BaseLayout",
})</script></body></html>`;

describe('extractSpecReference', () => {
  it('resolves a FastAPI SwaggerUIBundle url on the page origin', () => {
    expect(extractSpecReference(fastapi, page)?.href).toBe('https://charge-api.qacraft.org/openapi.json');
  });
  it('accepts double quotes, backticks and a late url key', () => {
    expect(extractSpecReference('SwaggerUIBundle({ dom_id: "#x", url: "./spec.yaml" })', page)?.href).toBe('https://charge-api.qacraft.org/spec.yaml');
    expect(extractSpecReference('SwaggerUIBundle({ url: `/a.json` })', page)?.pathname).toBe('/a.json');
  });
  it('takes the first entry of urls: [...]', () => {
    const html = "SwaggerUIBundle({ urls: [{ url: '/one.json', name: 'a' }, { url: '/two.json' }] })";
    expect(extractSpecReference(html, page)?.pathname).toBe('/one.json');
  });
  it('reads <redoc spec-url>', () => {
    expect(extractSpecReference('<redoc spec-url="/r.json"></redoc>', page)?.pathname).toBe('/r.json');
  });
  it('returns null when nothing is declared and does not guess dynamic urls', () => {
    expect(extractSpecReference('<html></html>', page)).toBeNull();
    expect(extractSpecReference("SwaggerUIBundle({ url: base + '/x' })", page)).toBeNull();
    expect(extractSpecReference('SwaggerUIBundle({ url: `${base}/x` })', page)).toBeNull();
  });
});

describe('findInitializerScript', () => {
  it('finds a same-origin swagger-initializer.js and refuses a foreign one', () => {
    const same = findInitializerScript('<script src="./swagger-initializer.js"></script>', new URL('https://a.test/docs/'));
    expect(same?.href).toBe('https://a.test/docs/swagger-initializer.js');
    expect(findInitializerScript('<script src="https://evil.test/swagger-initializer.js"></script>', page)).toBeNull();
    expect(findInitializerScript('<script src="/app.js"></script>', page)).toBeNull();
  });
});
