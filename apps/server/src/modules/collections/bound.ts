import { AppError } from '../../http/errors.js';

export const BOUND_MAX_DEPTH = 32;
export const BOUND_NODE_BUDGET = 20_000;

export interface BoundContext {
  nodes: number;
}

export function newBoundContext(): BoundContext {
  return { nodes: 0 };
}

/**
 * Copies a (possibly cyclic) dereferenced schema into an acyclic, JSON-safe tree.
 * A cycle is an object already on the current ancestor path, or one whose child is on that path (the dereferencer
 * builds a fresh wrapper per `$ref` that shares the target's children); a schema that is merely used twice is copied twice.
 */
function sharesAncestorChild(value: object, ancestors: ReadonlySet<object>): boolean {
  if (Array.isArray(value)) return false;
  return Object.values(value).some((child) => typeof child === 'object' && child !== null && ancestors.has(child));
}

export function boundSchema(value: unknown, ctx: BoundContext, depth = 0, ancestors: Set<object> = new Set()): unknown {
  if (typeof value !== 'object' || value === null) return value;
  if (ancestors.has(value) || sharesAncestorChild(value, ancestors)) return { 'x-studio-circular': true };
  if (depth > BOUND_MAX_DEPTH) return { 'x-studio-truncated': true };
  ctx.nodes += 1;
  if (ctx.nodes > BOUND_NODE_BUDGET) throw new AppError(400, 'SPEC_INVALID', 'OpenAPI document too complex');
  ancestors.add(value);
  try {
    if (Array.isArray(value)) return value.map((v) => boundSchema(v, ctx, depth + 1, ancestors));
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value)) out[key] = boundSchema(v, ctx, depth + 1, ancestors);
    return out;
  } finally {
    ancestors.delete(value);
  }
}
