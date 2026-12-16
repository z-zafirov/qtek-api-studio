import { MAX_GENERATED_STRING_LENGTH } from '@studio/contracts';
import { satisfies, type Constraints } from './constraints.js';

export interface MutationTarget {
  location: 'path' | 'query' | 'header' | 'body';
  name: string;
  required: boolean;
}

export interface Mutation {
  key: string;
  location: MutationTarget['location'];
  name: string;
  /** `undefined` omits the input. */
  value: string | number | boolean | undefined;
  valid: boolean;
  describe: string;
}

type Value = Exclude<Mutation['value'], undefined>;

const mutation = (t: MutationTarget, tag: string, value: Mutation['value'], valid: boolean, describe: string): Mutation => ({
  key: `${t.location}.${t.name}:${tag}${value === undefined ? '' : `=${String(value)}`}`,
  location: t.location,
  name: t.name,
  value,
  valid,
  describe: `${t.name} ${value === undefined ? 'omitted' : `= ${JSON.stringify(value)}`}: ${describe}`,
});

const lengthApplies = (c: Constraints): boolean => c.type === 'string' || c.type === undefined;
const numericApplies = (c: Constraints): boolean => c.type === 'integer' || c.type === 'number';

/** Why a string of this length cannot be generated, or undefined when it can. */
function lengthSkip(t: MutationTarget, length: number): string | undefined {
  if (length > MAX_GENERATED_STRING_LENGTH) return `a string of ${length} characters exceeds the generation limit of ${MAX_GENERATED_STRING_LENGTH}`;
  if (length === 0 && t.location === 'path') return 'an empty path segment would change the route';
  return undefined;
}

/** An integer step from `bound` that is exact; beyond 2^53 the step collapses onto the bound. */
const stepsExactly = (bound: number): boolean => Math.abs(bound) < Number.MAX_SAFE_INTEGER;

function lengthCandidates(c: Constraints): number[] {
  const out = [c.minLength !== undefined && c.minLength >= 1 ? c.minLength - 1 : undefined, c.minLength, c.maxLength, c.maxLength === undefined ? undefined : c.maxLength + 1];
  return out.filter((n): n is number => n !== undefined);
}

/** Reasons a documented bound derives no case, for the design warnings. */
export function skippedPoints(target: MutationTarget, c: Constraints): string[] {
  const out: string[] = [];
  if (c.enum === undefined && lengthApplies(c)) {
    for (const n of lengthCandidates(c)) {
      const why = lengthSkip(target, n);
      if (why !== undefined && !out.includes(why)) out.push(why);
    }
  }
  if (c.enum === undefined && numericApplies(c)) {
    for (const b of [c.minimum, c.maximum]) {
      if (b !== undefined && !stepsExactly(b.value)) out.push(`bound ${b.value} is beyond the exactly representable integer range`);
    }
  }
  return out;
}

/** A string outside the enum that still satisfies the length bounds, or undefined when none exists. */
function enumViolation(c: Constraints): string | undefined {
  const values = (c.enum ?? []).map(String);
  const length = Math.max(c.minLength ?? 0, 1);
  if (c.maxLength !== undefined && length > c.maxLength) return undefined;
  if (length > MAX_GENERATED_STRING_LENGTH) return undefined;
  const chars = 'zyxwvutsrqponmlkjihgfedcba';
  for (const ch of chars) {
    const candidate = ch.repeat(length);
    if (!values.includes(candidate)) return candidate;
  }
  return undefined;
}

/** Ordered: missing (non-path, required only), type, enum, minLength-1, maxLength+1, minimum, maximum. */
export function negativeMutations(target: MutationTarget, c: Constraints): Mutation[] {
  const out: Mutation[] = [];
  if (target.required && target.location !== 'path') out.push(mutation(target, 'missing', undefined, false, 'required input is missing'));
  if (c.type === 'integer' || c.type === 'number' || c.type === 'boolean') {
    out.push(mutation(target, 'type', 'abc', false, `not a valid ${c.type}`));
  }
  if (c.enum !== undefined) {
    const bad = enumViolation(c);
    if (bad !== undefined) out.push(mutation(target, 'enum', bad, false, 'outside the documented enum'));
  }
  const free = c.enum === undefined;
  if (free && lengthApplies(c)) {
    if (c.minLength !== undefined && c.minLength >= 1 && lengthSkip(target, c.minLength - 1) === undefined) {
      out.push(mutation(target, 'minLength-1', 'a'.repeat(c.minLength - 1), false, `shorter than minLength ${c.minLength}`));
    }
    if (c.maxLength !== undefined && lengthSkip(target, c.maxLength + 1) === undefined) {
      out.push(mutation(target, 'maxLength+1', 'a'.repeat(c.maxLength + 1), false, `longer than maxLength ${c.maxLength}`));
    }
  }
  if (free && numericApplies(c)) {
    if (c.minimum !== undefined && stepsExactly(c.minimum.value)) {
      const value = c.minimum.exclusive ? c.minimum.value : c.minimum.value - 1;
      out.push(mutation(target, 'minimum', value, false, c.minimum.exclusive ? `equal to exclusive minimum ${c.minimum.value}` : `below minimum ${c.minimum.value}`));
    }
    if (c.maximum !== undefined && stepsExactly(c.maximum.value)) {
      const value = c.maximum.exclusive ? c.maximum.value : c.maximum.value + 1;
      out.push(mutation(target, 'maximum', value, false, c.maximum.exclusive ? `equal to exclusive maximum ${c.maximum.value}` : `above maximum ${c.maximum.value}`));
    }
  }
  return out;
}

/** Edge values of the documented bounds, valid or not; validity comes from `satisfies`, never from position. */
export function boundaryMutations(target: MutationTarget, c: Constraints): Mutation[] {
  if (c.enum !== undefined) return [];
  const points: Value[] = [];
  if (lengthApplies(c)) {
    for (const n of lengthCandidates(c)) if (lengthSkip(target, n) === undefined) points.push('a'.repeat(n));
  }
  if (numericApplies(c)) {
    const step = c.type === 'integer' ? 1 : undefined;
    const lo = c.minimum !== undefined && stepsExactly(c.minimum.value) ? c.minimum : undefined;
    const hi = c.maximum !== undefined && stepsExactly(c.maximum.value) ? c.maximum : undefined;
    if (lo !== undefined) {
      if (!lo.exclusive) points.push(lo.value - 1);
      points.push(lo.value);
      if (lo.exclusive && step !== undefined) points.push(lo.value + step);
    }
    if (hi !== undefined) {
      if (hi.exclusive && step !== undefined) points.push(hi.value - step);
      points.push(hi.value);
      if (!hi.exclusive) points.push(hi.value + 1);
    }
  }
  const seen = new Set<Value>();
  const out: Mutation[] = [];
  for (const value of points) {
    if (seen.has(value)) continue;
    seen.add(value);
    const valid = satisfies(value, c);
    out.push(mutation(target, 'boundary', value, valid, valid ? 'documented boundary, valid' : 'just outside a documented boundary'));
  }
  return out;
}
