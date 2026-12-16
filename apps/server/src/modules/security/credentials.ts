import type { CredentialRefSummary } from '@studio/contracts';

/** Refs and labels only. Resolving values is a W1 concern and stays server-only. */
export interface CredentialStore {
  listRefs(): CredentialRefSummary[];
  has(ref: string): boolean;
}

export function createInMemoryCredentialStore(): CredentialStore {
  const refs: CredentialRefSummary[] = [];
  return {
    listRefs: () => refs.map((r) => ({ ...r })),
    has: (ref) => refs.some((r) => r.id === ref),
  };
}

/** Lists configured profiles as credential refs: profile id === credentialRef. Never carries a value. */
export function createProfileCredentialStore(profiles: readonly { id: string; label: string }[]): CredentialStore {
  const refs: CredentialRefSummary[] = profiles.map((p) => ({ id: p.id, label: p.label }));
  return {
    listRefs: () => refs.map((r) => ({ ...r })),
    has: (ref) => refs.some((r) => r.id === ref),
  };
}
