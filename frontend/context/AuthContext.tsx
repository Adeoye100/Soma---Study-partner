import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { Session, User } from '@supabase/supabase-js';
import { useAuth as useClerkAuth, useUser as useClerkUser } from '@clerk/react';
import { supabase } from '@/services/supabase';
import { registerAuthTokenGetter } from '../services/authToken';
import { reportClientAuthLog } from '../services/clientAuthLogger';

interface AuthContextValue {
  session: Session | null;
  user: User | null;
  loading: boolean;
  updateDisplayName: (newName: string) => Promise<void>;
}

const DISPLAY_NAME_STORAGE_PREFIX = 'somma_display_name_';

function loadStoredDisplayName(userId?: string): string | null {
  if (!userId) return null;
  try {
    const val = localStorage.getItem(`${DISPLAY_NAME_STORAGE_PREFIX}${userId}`);
    return val && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
}

const AuthContext = createContext<AuthContextValue>({
  session: null,
  user: null,
  loading: true,
  updateDisplayName: async () => {},
});

interface AuthProviderProps {
  children: React.ReactNode;
}

export const AuthProvider: React.FC<AuthProviderProps> = ({ children }) => {
  const { isLoaded: clerkLoaded, isSignedIn: clerkSignedIn, getToken: clerkGetToken } = useClerkAuth();
  const { user: clerkUser } = useClerkUser();

  const resolveClerkToken = useCallback(async (): Promise<string | null> => {
    if (!clerkSignedIn || !clerkGetToken) return null;
    return (await clerkGetToken()) ?? null;
  }, [clerkSignedIn, clerkGetToken]);

  useEffect(() => {
    registerAuthTokenGetter(resolveClerkToken);
    return () => {
      registerAuthTokenGetter(null);
    };
  }, [resolveClerkToken]);

  const [supabaseSession, setSupabaseSession] = useState<Session | null>(null);
  const [supabaseUser, setSupabaseUser] = useState<User | null>(null);
  const [supabaseLoading, setSupabaseLoading] = useState(true);

  useEffect(() => {
    let isMounted = true;

    const hydrateSession = async (): Promise<void> => {
      let timeoutId: number | null = null;
      try {
        const timeoutPromise = new Promise<null>((resolve) => {
          timeoutId = window.setTimeout(() => resolve(null), 4000);
        });
        const result = await Promise.race([supabase.auth.getSession(), timeoutPromise]);

        if (!isMounted) return;

        if (!result) {
          reportClientAuthLog({
            event: 'supabase_hydration_fallback',
            level: 'warn',
            code: 'timeout',
            message: 'Supabase session hydration timed out; continuing with Clerk auth.',
          });
          setSupabaseSession(null);
          setSupabaseUser(null);
          return;
        }

        const { data: { session }, error } = result;

        if (error) {
          reportClientAuthLog({
            event: 'supabase_hydration_fallback',
            level: 'warn',
            code: 'hydration_error',
            message: error.message || 'Supabase session hydration unavailable',
          });
          setSupabaseSession(null);
          setSupabaseUser(null);
        } else {
          setSupabaseSession(session);
          setSupabaseUser(session?.user ?? null);
        }
      } catch (err) {
        reportClientAuthLog({
          event: 'supabase_hydration_fallback',
          level: 'warn',
          code: 'exception',
          message: err instanceof Error ? err.message : 'Supabase session hydration skipped',
        });
        if (isMounted) {
          setSupabaseSession(null);
          setSupabaseUser(null);
        }
      } finally {
        if (timeoutId !== null) {
          window.clearTimeout(timeoutId);
        }
        if (isMounted) {
          setSupabaseLoading(false);
        }
      }
    };

    hydrateSession();

    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      async (event, nextSession) => {
        if (event === 'SIGNED_IN' || event === 'SIGNED_OUT') {
          reportClientAuthLog({
            event: 'auth_state_change',
            level: 'info',
            code: event,
            message: `Legacy auth state changed (${event}, activeSession=${Boolean(nextSession)})`,
          });
        }

        if (isMounted) {
          setSupabaseSession(nextSession);
          setSupabaseUser(nextSession?.user ?? null);
          setSupabaseLoading(false);
        }
      }
    );

    return () => {
      isMounted = false;
      subscription?.unsubscribe();
    };
  }, []);

  const [displayNameOverrides, setDisplayNameOverrides] = useState<Record<string, string>>({});

  const activeUserId = (clerkSignedIn && clerkUser?.id) || supabaseUser?.id || '';
  const storedDisplayName = displayNameOverrides[activeUserId] || loadStoredDisplayName(activeUserId);

  const mappedClerkUser: User | null = (clerkSignedIn && clerkUser)
    ? ({
        id: clerkUser.id,
        email: clerkUser.primaryEmailAddress?.emailAddress || clerkUser.username || 'user@somma.app',
        user_metadata: {
          full_name: storedDisplayName || clerkUser.fullName || clerkUser.firstName || 'Learner',
          avatar_url: clerkUser.imageUrl || '',
        },
        app_metadata: { provider: 'clerk' },
        aud: 'authenticated',
        created_at: clerkUser.createdAt ? new Date(clerkUser.createdAt).toISOString() : new Date().toISOString(),
      } as unknown as User)
    : null;

  const mappedClerkSession: Session | null = (clerkSignedIn && mappedClerkUser)
    ? ({
        access_token: 'clerk_active_session',
        refresh_token: '',
        expires_in: 3600,
        token_type: 'bearer',
        user: mappedClerkUser,
      } as unknown as Session)
    : null;

  const updateDisplayName = useCallback(async (rawName: string): Promise<void> => {
    const trimmed = rawName.trim().replace(/\s+/g, ' ');
    if (trimmed.length < 2 || trimmed.length > 60) {
      throw new Error('Display name must be between 2 and 60 characters.');
    }

    const targetUserId = (clerkSignedIn && clerkUser?.id) || supabaseUser?.id;
    if (targetUserId) {
      try {
        localStorage.setItem(`${DISPLAY_NAME_STORAGE_PREFIX}${targetUserId}`, trimmed);
      } catch {
        // ignore storage quota errors
      }
      setDisplayNameOverrides((prev) => ({ ...prev, [targetUserId]: trimmed }));
    }

    if (clerkSignedIn && clerkUser && typeof clerkUser.update === 'function') {
      const [firstName, ...rest] = trimmed.split(' ');
      const lastName = rest.join(' ');
      try {
        await clerkUser.update({ firstName, lastName });
      } catch {
        // Keep local override active if Clerk profile editing is disabled on the instance
      }
    } else if (supabaseUser) {
      try {
        await supabase.auth.updateUser({ data: { full_name: trimmed } });
      } catch {
        // Keep local override active if offline
      }
    }
  }, [clerkSignedIn, clerkUser, supabaseUser]);

  const [clerkLoadTimedOut, setClerkLoadTimedOut] = useState(false);

  useEffect(() => {
    if (clerkLoaded) {
      setClerkLoadTimedOut(false);
      return;
    }
    const timer = window.setTimeout(() => {
      reportClientAuthLog({
        event: 'clerk_init_timeout',
        level: 'error',
        code: 'clerk_init_8s_timeout',
        message: 'Clerk initialization timed out after 8s; releasing loading screen.',
      });
      setClerkLoadTimedOut(true);
    }, 8000);
    return () => window.clearTimeout(timer);
  }, [clerkLoaded]);

  const effectiveSupabaseUser: User | null = supabaseUser
    ? ({
        ...supabaseUser,
        user_metadata: {
          ...supabaseUser.user_metadata,
          full_name: storedDisplayName || supabaseUser.user_metadata?.full_name || supabaseUser.email?.split('@')[0] || 'Learner',
        },
      } as User)
    : null;

  const effectiveUser = mappedClerkUser || effectiveSupabaseUser;
  const effectiveSession = mappedClerkSession || supabaseSession;
  const effectiveLoading = (!clerkLoaded && !clerkLoadTimedOut) || (supabaseLoading && !clerkSignedIn);

  return (
    <AuthContext.Provider value={{ session: effectiveSession, user: effectiveUser, loading: effectiveLoading, updateDisplayName }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = (): AuthContextValue => useContext(AuthContext);

export default AuthProvider;
