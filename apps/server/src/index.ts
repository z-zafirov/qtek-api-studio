import { createApp } from './app.js';
import { ConfigError, loadServerConfig } from './config/env.js';
import { listenOrReject } from './start-server.js';

try {
  const config = loadServerConfig(process.env);
  try {
    await listenOrReject(createApp({ config }), config.port, config.host);
    console.log(`Server listening on http://${config.host}:${config.port} (AI: ${config.aiMode})`);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code ?? 'UNKNOWN';
    console.error(`Cannot listen on ${config.host}:${config.port}: ${code}`);
    process.exit(1);
  }
} catch (err) {
  if (err instanceof ConfigError) {
    console.error(err.message);
    process.exit(1);
  }
  throw err;
}
