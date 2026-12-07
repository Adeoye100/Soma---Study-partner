import React, { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { supabase } from '../services/supabase';
import { validateRedirect } from '../utils/authValidation';
import { humanizeError } from '../utils/errorMessages';
import Loader from './Loader';

const AuthCallback: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const handleAuthCallback = async () => {
      try {
        const providerError = searchParams.get('error_description') || searchParams.get('error');
        if (providerError) {
          setError(humanizeError(providerError, 'auth_signin'));
          setTimeout(() => {
            navigate('/login', { replace: true });
          }, 3000);
          return;
        }

        // Explicitly exchange the PKCE authorization code when present.
        const authCode = searchParams.get('code');
        if (authCode) {
          const { error: exchangeError } = await supabase.auth.exchangeCodeForSession(authCode);
          if (exchangeError) {
            setError(humanizeError(exchangeError, 'auth_signin'));
            setTimeout(() => {
              navigate('/login', { replace: true });
            }, 3000);
            return;
          }
        }

        const { data, error } = await supabase.auth.getSession();

        if (error) {
          setError(humanizeError(error, 'auth_signin'));
          // Redirect to login after a delay
          setTimeout(() => {
            navigate('/login', { replace: true });
          }, 3000);
          return;
        }

        if (data.session) {
          // Get original redirect if available
          const redirectTo = searchParams.get('redirect');
          const safeRedirect = validateRedirect(redirectTo, '/app');
          
          // User is authenticated, redirect to app
          navigate(safeRedirect, { replace: true });
        } else {
          // No session found, redirect to login
          navigate('/login', { replace: true });
        }
      } catch (err: any) {
        setError(humanizeError(err, 'auth_signin'));
        setTimeout(() => {
          navigate('/login', { replace: true });
        }, 3000);
      }
    };

    handleAuthCallback();
  }, [navigate, searchParams]);

  if (error) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-900 transition-colors duration-300">
        <div className="text-center p-8 max-w-md">
          <div className="text-red-600 dark:text-red-400 text-lg font-semibold mb-4 transition-colors duration-300">
            Authentication Error
          </div>
          <p className="text-slate-600 dark:text-slate-300 mb-4 transition-colors duration-300">
            {error}
          </p>
          <p className="text-sm text-slate-500 dark:text-slate-400 transition-colors duration-300">
            Redirecting to login page...
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-900 transition-colors duration-300">
      <div className="text-center">
        <Loader text="Completing authentication..." />
      </div>
    </div>
  );
};

export default AuthCallback;
