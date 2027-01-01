import { useEffect } from 'react';
import { supabase } from '@/services/supabase';

const HEARTBEAT_INTERVAL = 30 * 60 * 1000;

export function useSessionHeartbeat(): void {
  useEffect(() => {
    const heartbeat = async (): Promise<void> => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        return;
      }

      try {
        const { data: sessionData, error: sessionError } = await supabase.auth.getSession();

        if (sessionError || !sessionData.session) {
          return;
        }

        const { error: refreshError } = await supabase.auth.refreshSession();

        if (refreshError) {
          // Stay quiet during transient Supabase maintenance; Clerk handles production auth.
          return;
        }
      } catch {
        // Ignore transient network or maintenance errors on legacy Supabase heartbeat.
      }
    };

    heartbeat();

    const intervalId = setInterval(heartbeat, HEARTBEAT_INTERVAL);

    return () => {
      clearInterval(intervalId);
    };
  }, []);
}
