import { getStore } from '@/db';
import type { GenieSessionState, SessionConstraints } from '@/domain/types';

/**
 * Genie chat session constraints are stored server-side and attached to MCP/REST
 * calls via a session id header. The model cannot set user identity, address,
 * diet or allergens directly through tool arguments.
 */
export async function resolveGenieSession(
  sessionId: string | undefined,
  userId: string,
): Promise<GenieSessionState | null> {
  if (!sessionId) return null;
  return getStore().getGenieSession(sessionId, userId);
}

export function sessionConstraints(state: GenieSessionState | null): SessionConstraints | undefined {
  if (!state) return undefined;
  const c: SessionConstraints = { ...state.constraints };
  // Never trust unverified allergens as verified; keep them as unverified warnings.
  return c;
}
