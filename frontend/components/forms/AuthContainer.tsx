import React, { useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { SignIn, SignUp, useAuth as useClerkAuth } from '@clerk/react';
import { dark } from '@clerk/themes';
import { Check } from 'lucide-react';
import ShaderBackground from '../ShaderBackground';
import InspirationCard from '../InspirationCard';
import InfoModal from '../InfoModal';
import { SOMMA_LEGAL_LINKS } from '../../utils/legalLinks';
import { reportClientAuthLog } from '../../services/clientAuthLogger';
import AppIcon from '../AppIcon';
import LoginBackdrop from './LoginBackdrop';
import { useTheme } from '../../context/ThemeContext';

const LEGAL_CONSENT_STORAGE_KEY = 'somma_legal_accepted_v1';

function readStoredConsent(): boolean {
  try {
    return Boolean(localStorage.getItem(LEGAL_CONSENT_STORAGE_KEY));
  } catch {
    return false;
  }
}

function buildClerkAppearance(isDark: boolean) {
  if (isDark) {
    return {
      baseTheme: dark,
      variables: {
        colorBackground: '#252522',
        colorForeground: '#d8cbbc',
        colorMutedForeground: '#b2a797',
        colorNeutral: '#d8cbbc',
        colorPrimary: '#d8cbbc',
        colorPrimaryForeground: '#1e1e1c',
        colorInput: '#1e1e1c',
        colorInputForeground: '#d8cbbc',
        colorBorder: '#3d3a34',
        colorMuted: '#1e1e1c',
        borderRadius: '0px',
      },
      elements: {
        rootBox: 'w-full',
        cardBox: 'w-full shadow-none',
        card: 'w-full bg-transparent border-0 shadow-none p-2 sm:p-4',
        headerTitle: 'text-[#d8cbbc]',
        headerSubtitle: 'text-[#b2a797]',
        socialButtonsBlockButton:
          'border border-[#3d3a34] bg-[#1e1e1c] hover:bg-[#2d2c28] text-[#d8cbbc] shadow-none',
        socialButtonsBlockButtonText: 'text-[#d8cbbc] font-medium',
        dividerLine: 'bg-[#3d3a34]',
        dividerText: 'text-[#b2a797]',
        formFieldLabel: 'text-[#d8cbbc]',
        formFieldInput:
          'border border-[#3d3a34] bg-[#1e1e1c] text-[#d8cbbc] placeholder:text-[#9c9283] shadow-none',
        formButtonPrimary:
          'bg-[#d8cbbc] text-[#1e1e1c] hover:bg-[#e2d7ca] border border-[#d8cbbc] shadow-none',
        footer: 'bg-transparent border-t border-[#3d3a34]',
        footerActionText: 'text-[#b2a797]',
        footerActionLink: 'text-[#d8cbbc] hover:text-[#e2d7ca] font-semibold',
        identityPreviewText: 'text-[#d8cbbc]',
        identityPreviewEditButton: 'text-[#d8cbbc]',
        formResendCodeLink: 'text-[#d8cbbc]',
      },
    };
  }

  return {
    variables: {
      colorBackground: '#e2d7ca',
      colorForeground: '#1e1e1c',
      colorMutedForeground: '#544f47',
      colorNeutral: '#1e1e1c',
      colorPrimary: '#1e1e1c',
      colorPrimaryForeground: '#d8cbbc',
      colorInput: '#ede4d9',
      colorInputForeground: '#1e1e1c',
      colorBorder: '#b4a490',
      colorMuted: '#d8cbbc',
      borderRadius: '0px',
    },
    elements: {
      rootBox: 'w-full',
      cardBox: 'w-full shadow-none',
      card: 'w-full bg-transparent border-0 shadow-none p-2 sm:p-4',
      headerTitle: 'text-[#1e1e1c]',
      headerSubtitle: 'text-[#3f3b35]',
      socialButtonsBlockButton:
        'border border-[#b4a490] bg-[#d8cbbc] hover:bg-[#cdc0b0] text-[#1e1e1c] shadow-none',
      socialButtonsBlockButtonText: 'text-[#1e1e1c] font-medium',
      dividerLine: 'bg-[#b4a490]',
      dividerText: 'text-[#544f47]',
      formFieldLabel: 'text-[#1e1e1c]',
      formFieldInput:
        'border border-[#b4a490] bg-[#ede4d9] text-[#1e1e1c] placeholder:text-[#544f47] shadow-none',
      formButtonPrimary:
        'bg-[#1e1e1c] text-[#d8cbbc] hover:bg-[#35332e] border border-[#1e1e1c] shadow-none',
      footer: 'bg-transparent border-t border-[#b4a490]',
      footerActionText: 'text-[#3f3b35]',
      footerActionLink: 'text-[#1e1e1c] hover:text-[#35332e] font-semibold',
      identityPreviewText: 'text-[#1e1e1c]',
      identityPreviewEditButton: 'text-[#1e1e1c]',
      formResendCodeLink: 'text-[#1e1e1c]',
    },
  };
}

const AuthContainer: React.FC = () => {
  const location = useLocation();
  const { resolved } = useTheme();
  const { isLoaded: clerkLoaded } = useClerkAuth();
  const [showTerms, setShowTerms] = useState(false);
  const [hasAgreed, setHasAgreed] = useState<boolean>(() => readStoredConsent());
  const [clerkTimedOut, setClerkTimedOut] = useState(false);
  const isDark = resolved === 'dark';
  const clerkAppearance = useMemo(() => buildClerkAppearance(isDark), [isDark]);
  const searchParams = new URLSearchParams(location.search);
  const inviteTopic = searchParams.get('topic')?.trim() || '';
  const hasInvite = Boolean(searchParams.get('invite'));
  const isSignup = Boolean(location.state?.showSignup || location.pathname.includes('/signup') || hasInvite);

  useEffect(() => {
    if (clerkLoaded) {
      setClerkTimedOut(false);
      return;
    }
    const timer = window.setTimeout(() => {
      reportClientAuthLog({
        event: 'clerk_widget_timeout',
        level: 'error',
        code: 'clerk_widget_8s_timeout',
        message: 'Clerk sign-in/sign-up widget did not finish loading within 8s.',
      });
      setClerkTimedOut(true);
    }, 8000);
    return () => window.clearTimeout(timer);
  }, [clerkLoaded]);

  const handleToggleAgree = () => {
    setHasAgreed((prev) => {
      const next = !prev;
      try {
        if (next) {
          localStorage.setItem(LEGAL_CONSENT_STORAGE_KEY, new Date().toISOString());
        } else {
          localStorage.removeItem(LEGAL_CONSENT_STORAGE_KEY);
        }
      } catch {
        // Ignore storage errors in restricted browsing modes
      }
      return next;
    });
  };

  return (
    <div className="relative isolate min-h-screen flex items-center justify-center bg-[#1e1e1c] px-4 sm:px-6 py-8">
      <LoginBackdrop />

      <div className="relative z-10 max-w-4xl w-full grid grid-cols-1 md:grid-cols-2 gap-6 md:gap-8 items-center">
        {/* Left side - Branding and Info */}
        <div className="hidden md:flex flex-col p-6 md:p-8">
          <div className="flex items-center gap-3 mb-4">
            <AppIcon className="h-9 sm:h-11 w-9 sm:w-11 shrink-0" />
            <h1
              className="font-['Preospe'] text-3xl sm:text-4xl font-bold uppercase tracking-wider text-[#d8cbbc]"
              style={{ fontFamily: "'Preospe', sans-serif" }}
            >
              Somma
            </h1>
          </div>
          <p className="text-[#d8cbbc]/85 text-base sm:text-lg mb-6 text-pretty max-w-md">
            Your focused AI study partner. Generate practice exams from your course notes and master every topic.
          </p>
          {hasInvite && (
            <div
              data-testid="exam-invite-banner"
              className="mb-6 border border-[#3d3a34] bg-[#252522] p-3.5 text-xs text-[#d8cbbc]"
            >
              <p className="font-mono uppercase tracking-wider text-[10px] text-[#a89d8e]">
                Proctored Exam Invitation
              </p>
              <p className="mt-1 leading-relaxed">
                You were invited to take a practice exam{inviteTopic ? ` on ${inviteTopic}` : ''}. Sign up to start your attempt.
              </p>
            </div>
          )}
          <div className="hidden lg:block">
            <InspirationCard />
          </div>
        </div>

        {/* Right side - Clerk Auth Alone */}
        <div className="w-full">
          <ShaderBackground className="p-4 sm:p-6 md:p-8">
            {showTerms && <InfoModal onClose={() => setShowTerms(false)} />}
            <div className="flex flex-col items-center w-full">
              <div className="relative w-full flex flex-col items-center">
                {!clerkLoaded && clerkTimedOut ? (
                  <div
                    role="alert"
                    className={`w-full border p-4 text-center text-xs leading-relaxed ${
                      isDark
                        ? 'border-[#3d3a34] bg-[#252522] text-[#d8cbbc]'
                        : 'border-[#b4a490] bg-[#e2d7ca] text-[#1e1e1c]'
                    }`}
                  >
                    <p className="font-mono text-[11px] uppercase tracking-wider font-semibold">
                      Sign-in widget did not load
                    </p>
                    <p className="mt-1.5 opacity-85">
                      Please refresh the page or check that your network allows authentication scripts from Clerk.
                    </p>
                    <button
                      type="button"
                      onClick={() => window.location.reload()}
                      className={`mt-3 h-8 px-4 border text-xs font-mono font-semibold uppercase tracking-wider ${
                        isDark
                          ? 'border-[#d8cbbc] bg-[#d8cbbc] text-[#1e1e1c]'
                          : 'border-[#1e1e1c] bg-[#1e1e1c] text-[#d8cbbc]'
                      }`}
                    >
                      Reload page
                    </button>
                  </div>
                ) : (
                  <div
                    className={`w-full transition-opacity duration-200 ${
                      hasAgreed ? 'opacity-100' : 'opacity-45 pointer-events-none select-none'
                    }`}
                    aria-disabled={!hasAgreed}
                  >
                    {isSignup ? (
                      <SignUp
                        routing="hash"
                        signInUrl="/login"
                        fallbackRedirectUrl="/dashboard"
                        appearance={clerkAppearance}
                      />
                    ) : (
                      <SignIn
                        routing="hash"
                        signUpUrl="/signup"
                        fallbackRedirectUrl="/dashboard"
                        appearance={clerkAppearance}
                      />
                    )}
                  </div>
                )}

                {!hasAgreed && (!clerkTimedOut || clerkLoaded) && (
                  <div
                    data-testid="legal-consent-gate"
                    className={`mt-3 w-full border px-3 py-2 text-center text-[11px] font-mono ${
                      isDark
                        ? 'border-[#3d3a34] bg-[#1e1e1c]/90 text-[#d8cbbc]'
                        : 'border-[#b4a490] bg-[#ede4d9] text-[#1e1e1c]'
                    }`}
                  >
                    Confirm agreement below to unlock sign in.
                  </div>
                )}
              </div>

              <div
                className={`mt-4 w-full max-w-sm border p-3 transition-colors ${
                  isDark
                    ? hasAgreed
                      ? 'border-[#d8cbbc]/60 bg-[#252522]'
                      : 'border-[#3d3a34] bg-[#1e1e1c]'
                    : hasAgreed
                      ? 'border-[#1e1e1c] bg-[#e2d7ca]'
                      : 'border-[#b4a490] bg-[#ede4d9]'
                }`}
              >
                <div className="flex items-start gap-2.5 text-left">
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={hasAgreed}
                    aria-label="I agree to Somma's Terms, Privacy Policy, Refund Policy, and EULA"
                    data-testid="auth-agree-checkbox"
                    onClick={handleToggleAgree}
                    className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 ${
                      isDark
                        ? hasAgreed
                          ? 'border-[#d8cbbc] bg-[#d8cbbc] text-[#1e1e1c] focus-visible:ring-[#d8cbbc]'
                          : 'border-[#6d665c] bg-transparent text-transparent hover:border-[#d8cbbc] focus-visible:ring-[#d8cbbc]'
                        : hasAgreed
                          ? 'border-[#1e1e1c] bg-[#1e1e1c] text-[#d8cbbc] focus-visible:ring-[#1e1e1c]'
                          : 'border-[#7c7162] bg-transparent text-transparent hover:border-[#1e1e1c] focus-visible:ring-[#1e1e1c]'
                    }`}
                  >
                    <Check className="h-3 w-3" strokeWidth={3} aria-hidden="true" />
                  </button>
                  <p
                    className={`text-[11px] leading-relaxed ${
                      isDark ? 'text-[#b2a797]' : 'text-[#3f3b35]'
                    }`}
                  >
                    I agree to Somma&apos;s{' '}
                    <a
                      href={SOMMA_LEGAL_LINKS.terms}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={`underline underline-offset-2 hover:opacity-80 ${
                        isDark ? 'text-[#d8cbbc]' : 'text-[#1e1e1c]'
                      }`}
                    >
                      Terms
                    </a>
                    ,{' '}
                    <a
                      href={SOMMA_LEGAL_LINKS.privacy}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={`underline underline-offset-2 hover:opacity-80 ${
                        isDark ? 'text-[#d8cbbc]' : 'text-[#1e1e1c]'
                      }`}
                    >
                      Privacy Policy
                    </a>
                    ,{' '}
                    <a
                      href={SOMMA_LEGAL_LINKS.refund}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={`underline underline-offset-2 hover:opacity-80 ${
                        isDark ? 'text-[#d8cbbc]' : 'text-[#1e1e1c]'
                      }`}
                    >
                      Refund Policy
                    </a>
                    , and{' '}
                    <a
                      href={SOMMA_LEGAL_LINKS.eula}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={`underline underline-offset-2 hover:opacity-80 ${
                        isDark ? 'text-[#d8cbbc]' : 'text-[#1e1e1c]'
                      }`}
                    >
                      EULA
                    </a>
                    .
                  </p>
                </div>

                <button
                  type="button"
                  data-testid="auth-agree-button"
                  onClick={handleToggleAgree}
                  className={`mt-2.5 h-8 w-full border text-[11px] font-mono font-semibold uppercase tracking-wider transition-colors ${
                    isDark
                      ? hasAgreed
                        ? 'border-[#3d3a34] bg-[#1e1e1c] text-[#d8cbbc] hover:bg-[#2d2c28]'
                        : 'border-[#d8cbbc] bg-[#d8cbbc] text-[#1e1e1c] hover:bg-[#e2d7ca]'
                      : hasAgreed
                        ? 'border-[#b4a490] bg-[#d8cbbc] text-[#1e1e1c] hover:bg-[#cdc0b0]'
                        : 'border-[#1e1e1c] bg-[#1e1e1c] text-[#d8cbbc] hover:bg-[#35332e]'
                  }`}
                >
                  {hasAgreed ? '[OK] Agreed to Terms & Policies' : 'I Agree & Continue'}
                </button>
              </div>
            </div>
          </ShaderBackground>
        </div>
      </div>
    </div>
  );
};

export default AuthContainer;
