import { listenOrReject } from '../start-server.js';
import { createFallbackApp } from './fallback-app.js';

const PORT = 4010;
const HOST = '127.0.0.1';

const username = process.env['FALLBACK_AUTH_USERNAME'];
const password = process.env['FALLBACK_AUTH_PASSWORD'];
const auth = username !== undefined && username !== '' && password !== undefined && password !== '' ? { username, password } : undefined;

try {
  await listenOrReject(createFallbackApp({ ...(auth === undefined ? {} : { auth }), exposeIssuedTokens: process.env['FALLBACK_EXPOSE_ISSUED_TOKENS'] === 'true' }), PORT, HOST);
  console.log(`FALLBACK fixture server listening on http://${HOST}:${PORT}`);
} catch (err) {
  const code = (err as NodeJS.ErrnoException).code ?? 'UNKNOWN';
  console.error(`Cannot listen on ${HOST}:${PORT}: ${code}`);
  process.exit(1);
}
