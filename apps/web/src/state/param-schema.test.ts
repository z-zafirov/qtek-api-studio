import { describe, expect, it } from 'vitest';
import { paramSchemaInfo } from './param-schema.js';

describe('paramSchemaInfo', () => {
  it.each([undefined, null, 'x', 3, []])('returns nothing for %j', (schema) => {
    expect(paramSchemaInfo(schema)).toEqual({});
  });
  it('reads type, format, enum, default and bounds as display values', () => {
    expect(paramSchemaInfo({ type: 'integer', format: 'int32', enum: [1, 2], default: 0, minimum: 1, maximum: 9 })).toEqual({
      type: 'integer',
      format: 'int32',
      enumValues: ['1', '2'],
      defaultValue: '0',
      minimum: 1,
      maximum: 9,
    });
  });
  it('omits absent fields', () => {
    expect(Object.keys(paramSchemaInfo({ type: 'string' }))).toEqual(['type']);
  });
});
