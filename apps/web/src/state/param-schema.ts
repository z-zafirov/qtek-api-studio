export interface ParamSchemaInfo {
  type?: string;
  format?: string;
  enumValues?: string[];
  defaultValue?: string;
  minimum?: number;
  maximum?: number;
}

const text = (v: unknown): string => (typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v));

/** Display only: these never become validation attributes, so negative and invalid test values stay possible. */
export function paramSchemaInfo(schema: unknown): ParamSchemaInfo {
  if (typeof schema !== 'object' || schema === null) return {};
  const s = schema as Record<string, unknown>;
  const info: ParamSchemaInfo = {};
  if (typeof s['type'] === 'string') info.type = s['type'];
  if (typeof s['format'] === 'string') info.format = s['format'];
  if (Array.isArray(s['enum'])) info.enumValues = s['enum'].map(text);
  if (s['default'] !== undefined) info.defaultValue = text(s['default']);
  if (typeof s['minimum'] === 'number') info.minimum = s['minimum'];
  if (typeof s['maximum'] === 'number') info.maximum = s['maximum'];
  return info;
}
