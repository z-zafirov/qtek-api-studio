import type { HttpMethod } from '@studio/contracts';

export function MethodBadge({ method }: { method: HttpMethod }) {
  return <span className={`method-badge ${method.toLowerCase()}`}>{method}</span>;
}
