import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AJV_NOOP_KEYWORDS, AJV_OPTIONS, checkSchemaAssertable, dialectFor, openapi30ToJsonSchema2020, toAjvSchema, validateAgainstSchema } from './json-schema.js';

const fallback = JSON.parse(
  readFileSync(new URL('../../../../../fixtures/fallback/charge-like.openapi.json', import.meta.url), 'utf8'),
) as { components: { schemas: { Station: unknown } } };

describe('dialectFor', () => {
  it('selects the dialect from the OpenAPI version', () => {
    expect(dialectFor('3.0.3')).toBe('openapi-3.0');
    expect(dialectFor('3.1.0')).toBe('openapi-3.1');
  });
});

describe('openapi30ToJsonSchema2020', () => {
  it('converts nullable on a type and on an enum', () => {
    expect(openapi30ToJsonSchema2020({ type: 'string', nullable: true })).toEqual({ type: ['string', 'null'] });
    expect(openapi30ToJsonSchema2020({ type: 'string', enum: ['a'], nullable: true })).toEqual({ type: ['string', 'null'], enum: ['a', null] });
    expect(openapi30ToJsonSchema2020({ type: 'string', nullable: false })).toEqual({ type: 'string' });
  });
  it('converts boolean exclusive bounds to the numeric form', () => {
    expect(openapi30ToJsonSchema2020({ type: 'number', minimum: 0, exclusiveMinimum: true, maximum: 9, exclusiveMaximum: false })).toEqual({
      type: 'number',
      exclusiveMinimum: 0,
      maximum: 9,
    });
  });
  it('recurses into properties and items, strips x-* keys, and leaves data keywords alone', () => {
    const out = openapi30ToJsonSchema2020({
      'x-vendor': 1,
      type: 'object',
      properties: { 'x-prop': { type: 'integer', nullable: true, 'x-a': 1 }, list: { type: 'array', items: { type: 'string', nullable: true } } },
      example: { nullable: true, 'x-keep': 1 },
    });
    expect(out).toEqual({
      type: 'object',
      properties: { 'x-prop': { type: ['integer', 'null'] }, list: { type: 'array', items: { type: ['string', 'null'] } } },
      example: { nullable: true, 'x-keep': 1 },
    });
  });
  it('is idempotent and leaves 3.1 numeric exclusive bounds unchanged', () => {
    const v31 = { type: ['number', 'null'], exclusiveMinimum: 0 };
    expect(openapi30ToJsonSchema2020(v31)).toEqual(v31);
    const once = openapi30ToJsonSchema2020({ type: 'number', minimum: 1, exclusiveMinimum: true, nullable: true });
    expect(openapi30ToJsonSchema2020(once)).toEqual(once);
  });
  it('does not mutate its input', () => {
    const input = { type: 'string', nullable: true };
    openapi30ToJsonSchema2020(input);
    expect(input).toEqual({ type: 'string', nullable: true });
  });
});

describe('shared ajv configuration', () => {
  it('toAjvSchema converts 3.0 nullable and leaves 3.1 as is', () => {
    expect(toAjvSchema({ type: 'string', nullable: true }, 'openapi-3.0')).toEqual({ type: ['string', 'null'] });
    expect(toAjvSchema({ type: ['string', 'null'] }, 'openapi-3.1')).toEqual({ type: ['string', 'null'] });
  });
  it('exposes the options and the no-op keywords the exported suites reuse', () => {
    expect(AJV_OPTIONS).toMatchObject({ strict: true, validateFormats: false, allErrors: false });
    expect([...AJV_NOOP_KEYWORDS]).toEqual(['example', 'xml', 'externalDocs', 'discriminator']);
  });
});

describe('checkSchemaAssertable', () => {
  it('flags empty, marker and uncompilable schemas', () => {
    expect(checkSchemaAssertable({}, 'openapi-3.0')).toMatchObject({ ok: false, reason: 'empty' });
    expect(checkSchemaAssertable({ description: 'only an annotation' }, 'openapi-3.1')).toMatchObject({ ok: false, reason: 'empty' });
    expect(checkSchemaAssertable({ type: 'object', properties: { a: { 'x-studio-circular': true } } }, 'openapi-3.0')).toMatchObject({
      ok: false,
      reason: 'marker',
      message: expect.stringContaining('circular'),
    });
    expect(checkSchemaAssertable({ items: { 'x-studio-truncated': true } }, 'openapi-3.1')).toMatchObject({
      ok: false,
      reason: 'marker',
      message: expect.stringContaining('truncated'),
    });
    expect(checkSchemaAssertable({ type: 'strnig' }, 'openapi-3.1')).toMatchObject({ ok: false, reason: 'compile' });
    expect(checkSchemaAssertable({ type: 'string', bogusKeyword: 1 }, 'openapi-3.1')).toMatchObject({ ok: false, reason: 'compile' });
    expect(checkSchemaAssertable('nope', 'openapi-3.1')).toMatchObject({ ok: false, reason: 'compile' });
  });
  it('treats schemas that enforce nothing as empty, judged on the converted schema', () => {
    expect(checkSchemaAssertable(true, 'openapi-3.1')).toMatchObject({ ok: false, reason: 'empty' });
    expect(checkSchemaAssertable({ nullable: true }, 'openapi-3.0')).toMatchObject({ ok: false, reason: 'empty' });
    expect(checkSchemaAssertable({ format: 'uuid' }, 'openapi-3.1')).toMatchObject({ ok: false, reason: 'empty' });
    expect(checkSchemaAssertable({ allOf: [{}] }, 'openapi-3.1')).toMatchObject({ ok: false, reason: 'empty' });
    expect(checkSchemaAssertable({ anyOf: [{ description: 'x' }, { format: 'date' }] }, 'openapi-3.1')).toMatchObject({ ok: false, reason: 'empty' });
    expect(checkSchemaAssertable({ exclusiveMinimum: true }, 'openapi-3.0')).toMatchObject({ ok: false, reason: 'empty' });
    expect(checkSchemaAssertable({ discriminator: { propertyName: 'kind' } }, 'openapi-3.0')).toMatchObject({ ok: false, reason: 'empty' });
    expect(checkSchemaAssertable({ $schema: 'https://json-schema.org/draft/2020-12/schema', $comment: 'c', $defs: { a: { type: 'string' } } }, 'openapi-3.1')).toMatchObject({
      ok: false,
      reason: 'empty',
    });
    expect(checkSchemaAssertable({ allOf: [{}, { type: 'string' }] }, 'openapi-3.1')).toEqual({ ok: true });
    expect(checkSchemaAssertable({ type: 'string', nullable: true }, 'openapi-3.0')).toEqual({ ok: true });
  });
  it('accepts the fallback Station schema and OpenAPI annotation keywords', () => {
    expect(checkSchemaAssertable(fallback.components.schemas.Station, 'openapi-3.0')).toEqual({ ok: true });
    expect(checkSchemaAssertable({ type: 'string', example: 'a', xml: { name: 'a' }, format: 'uuid' }, 'openapi-3.0')).toEqual({ ok: true });
  });
});

describe('validateAgainstSchema', () => {
  it('validates 3.0 nullable and 3.1 type arrays', () => {
    expect(validateAgainstSchema(null, { type: 'string', nullable: true }, 'openapi-3.0')).toEqual({ ok: true });
    expect(validateAgainstSchema(null, { type: ['string', 'null'] }, 'openapi-3.1')).toEqual({ ok: true });
    expect(validateAgainstSchema(null, { type: 'string' }, 'openapi-3.0').ok).toBe(false);
  });
  it('validates 3.0 boolean exclusive bounds', () => {
    const schema = { type: 'number', minimum: 0, exclusiveMinimum: true };
    expect(validateAgainstSchema(0, schema, 'openapi-3.0').ok).toBe(false);
    expect(validateAgainstSchema(0.5, schema, 'openapi-3.0').ok).toBe(true);
  });
  it('lists instancePath/keyword pairs and never data values', () => {
    const canary = ['sec', 'ret', '-canary'].join('');
    const props = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`p${i}`, { type: 'integer' }]));
    const value = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`p${i}`, canary]));
    const result = validateAgainstSchema(value, { type: 'object', properties: props }, 'openapi-3.0');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).not.toContain(canary);
      expect(result.message).toContain('/p0 type');
    }
  });
  it('caps long response keys and the whole message', () => {
    const key = 'k'.repeat(500);
    const result = validateAgainstSchema({ [key]: 'x' }, { type: 'object', properties: { [key]: { type: 'integer' } } }, 'openapi-3.0');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).not.toContain(key);
      expect(result.message.length).toBeLessThanOrEqual(400);
    }
  });
  it('reports a compile failure instead of throwing', () => {
    expect(validateAgainstSchema(1, { type: 'strnig' }, 'openapi-3.0')).toMatchObject({ ok: false });
  });
});
