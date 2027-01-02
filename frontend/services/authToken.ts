import { supabase } from './supabase';
import { reportClientAuthLog } from './clientAuthLogger';

export type AuthTokenGetter = () => Promise<string | null>;

let registeredTokenGetter: AuthTokenGetter | null = null;

/**
 * Register the active identity provider's token getter (Clerk `getToken`).
 */
export function registerAuthTokenGetter(getter: AuthTokenGetter | null): void {
  registeredTokenGetter = getter;
}

/**
 * Retrieve a Bearer access token for backend API requests.
 * Priority: explicit token -> registered Clerk getter -> legacy Supabase session.
 */
export async function getAuthToken(explicitToken?: string | null): Promise<string | null> {
  if (explicitToken && explicitToken.trim()) {
    return explicitToken.trim();
  }

  if (registeredTokenGetter) {
    try {
      const clerkToken = await registeredTokenGetter();
      if (clerkToken && clerkToken.trim()) {
        return clerkToken.trim();
      }
    } catch (err) {
      reportClientAuthLog({
        event: 'clerk_token_error',
        level: 'error',
        code: 'clerk_get_token_failed',
        message: err instanceof Error ? err.message : 'Failed to retrieve Clerk session token',
      });
    }
  }

  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (session?.access_token) {
      return session.access_token;
    }
  } catch (err) {
    reportClientAuthLog({
      event: 'supabase_hydration_fallback',
      level: 'warn',
      code: 'fallback_session_failed',
      message: err instanceof Error ? err.message : 'Failed to retrieve fallback session',
    });
  }

  return null;
}
