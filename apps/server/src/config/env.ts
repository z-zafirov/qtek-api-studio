import { z } from 'zod';

export interface ServerConfig {
  host: string;
  port: number;
  aiMode: 'disabled' | 'mock';
  chargeDemoEnabled: boolean;
  authConfigPath?: string;
}

export class ConfigError extends Error {
  constructor(issues: string[]) {
    super(`Invalid server configuration:\n${issues.map((i) => `- ${i}`).join('\n')}`);
    this.name = 'ConfigError';
  }
}

const PortSchema = z.coerce.number().int().min(1).max(65535);

export function loadServerConfig(env: Record<string, string | undefined>): ServerConfig {
  const issues: string[] = [];

  const host = env['HOST'] === undefined || env['HOST'] === '' ? '127.0.0.1' : env['HOST'];

  let port = 3001;
  if (env['PORT'] !== undefined && env['PORT'] !== '') {
    const parsed = PortSchema.safeParse(env['PORT']);
    if (parsed.success) port = parsed.data;
    else issues.push('PORT must be an integer between 1 and 65535');
  }

  let aiMode: ServerConfig['aiMode'] = 'disabled';
  const rawMode = env['AI_MODE'];
  if (rawMode !== undefined && rawMode !== '') {
    if (rawMode === 'live') {
      issues.push('AI_MODE=live requires an approved corporate AI provider; none is configured in W0');
    } else if (rawMode === 'mock' || rawMode === 'disabled') {
      aiMode = rawMode;
    } else {
      issues.push('AI_MODE must be one of: disabled, mock');
    }
  }

  let chargeDemoEnabled = false;
  const rawCharge = env['CHARGE_DEMO_ENABLED'];
  if (rawCharge !== undefined && rawCharge !== '') {
    if (rawCharge === 'true') chargeDemoEnabled = true;
    else if (rawCharge !== 'false') issues.push('CHARGE_DEMO_ENABLED must be true or false');
  }

  const authConfigPath = env['STUDIO_AUTH_CONFIG'] === undefined || env['STUDIO_AUTH_CONFIG'] === '' ? undefined : env['STUDIO_AUTH_CONFIG'];

  if (issues.length > 0) throw new ConfigError(issues);
  return { host, port, aiMode, chargeDemoEnabled, ...(authConfigPath === undefined ? {} : { authConfigPath }) };
}
