import { supabase } from './supabase';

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
      console.error('[authToken] Failed to retrieve Clerk session token:', err);
    }
  }

  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (session?.access_token) {
      return session.access_token;
    }
  } catch (err) {
    console.error('[authToken] Failed to retrieve fallback session:', err);
  }

  return null;
}
