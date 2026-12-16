import { describe, expect, it } from 'vitest';
import { createInMemoryCredentialStore } from './credentials.js';

describe('credential store', () => {
  it('starts empty', () => {
    const store = createInMemoryCredentialStore();
    expect(store.listRefs()).toEqual([]);
    expect(store.has('anything')).toBe(false);
  });
  it('exposes no value-returning member', () => {
    expect(Object.keys(createInMemoryCredentialStore()).sort()).toEqual(['has', 'listRefs']);
  });
});
