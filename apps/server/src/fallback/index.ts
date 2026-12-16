import { listenOrReject } from '../start-server.js';
import { createFallbackApp } from './fallback-app.js';

const PORT = 4010;
const HOST = '127.0.0.1';

try {
  await listenOrReject(createFallbackApp(), PORT, HOST);
  console.log(`FALLBACK fixture server listening on http://${HOST}:${PORT}`);
} catch (err) {
  const code = (err as NodeJS.ErrnoException).code ?? 'UNKNOWN';
  console.error(`Cannot listen on ${HOST}:${PORT}: ${code}`);
  process.exit(1);
}
