/** Static, pure extraction of the OpenAPI URL a Swagger UI page declares. No script is ever executed. */

const BUNDLE_WINDOW = 4000;
const URL_KEY = /(?<![\w$.])url\s*:\s*(['"`])((?:(?!\1)[^\n\\])*)\1/;

function resolve(raw: string, pageUrl: URL): URL | null {
  if (raw === '' || raw.includes('${')) return null;
  try {
    return new URL(raw, pageUrl);
  } catch {
    return null;
  }
}

export function extractSpecReference(html: string, pageUrl: URL): URL | null {
  const bundle = /SwaggerUIBundle\s*\(\s*\{/.exec(html);
  if (bundle !== null) {
    const body = html.slice(bundle.index + bundle[0].length, bundle.index + bundle[0].length + BUNDLE_WINDOW);
    const m = URL_KEY.exec(body);
    if (m?.[2] !== undefined) return resolve(m[2], pageUrl);
  }
  const redoc = /<redoc\b[^>]*\bspec-url\s*=\s*(["'])(.*?)\1/is.exec(html);
  if (redoc?.[2] !== undefined) return resolve(redoc[2], pageUrl);
  return null;
}

export function findInitializerScript(html: string, pageUrl: URL): URL | null {
  const m = /<script\b[^>]*\bsrc\s*=\s*(["'])([^"']*swagger-initializer\.js[^"']*)\1/i.exec(html);
  if (m?.[2] === undefined) return null;
  const url = resolve(m[2], pageUrl);
  return url !== null && url.origin === pageUrl.origin ? url : null;
}
