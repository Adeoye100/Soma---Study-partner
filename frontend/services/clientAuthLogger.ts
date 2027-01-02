import { apiUrl } from '../utils/apiBase';

export type ClientAuthLogEvent =
  | 'clerk_init_timeout'
  | 'clerk_widget_timeout'
  | 'clerk_script_error'
  | 'clerk_token_error'
  | 'auth_state_change'
  | 'supabase_hydration_fallback';

export type ClientAuthLogLevel = 'info' | 'warn' | 'error';

export interface ClientAuthLogPayload {
  event: ClientAuthLogEvent;
  level: ClientAuthLogLevel;
  message?: string;
  code?: string;
}

const DEDUPE_WINDOW_MS = 30_000;
const recentSent = new Map<string, number>();
let globalListenersInstalled = false;

function sanitizeClientMessage(raw?: string): string {
  if (!raw) return '';
  return raw
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
    .replace(/eyJ[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]*/g, '[JWT_REDACTED]')
    .replace(/\b(?:sk|pk)_(?:live|test)_[A-Za-z0-9_]+/g, '[KEY_REDACTED]')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[EMAIL_REDACTED]')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, 240);
}

/**
 * Forward sanitized Clerk/auth diagnostics to the Render backend logs (`[ClientAuthLog]`)
 * instead of printing noisy internal auth logs to production browser consoles.
 */
export function reportClientAuthLog(payload: ClientAuthLogPayload): void {
  const safeMessage = sanitizeClientMessage(payload.message);
  const safeCode = payload.code ? payload.code.trim().slice(0, 64) : undefined;

  // Keep local browser console helpful in local development only
  if (typeof import.meta !== 'undefined' && import.meta.env?.DEV) {
    const fn = payload.level === 'error' ? console.error : payload.level === 'warn' ? console.warn : console.info;
    fn(`[ClientAuthLog:${payload.event}]`, safeMessage || safeCode || '');
  }

  if (typeof window === 'undefined' || typeof fetch !== 'function') return;
  if (typeof import.meta !== 'undefined' && import.meta.env?.MODE === 'test') return;

  const dedupeKey = `${payload.event}:${safeCode || ''}:${safeMessage.slice(0, 80)}`;
  const now = Date.now();
  const prev = recentSent.get(dedupeKey);
  if (prev && now - prev < DEDUPE_WINDOW_MS) {
    return;
  }
  recentSent.set(dedupeKey, now);

  const body = JSON.stringify({
    event: payload.event,
    level: payload.level,
    message: safeMessage,
    ...(safeCode ? { code: safeCode } : {}),
    host: window.location.hostname,
    path: window.location.pathname,
  });

  const endpoint = apiUrl('/api/health/client-auth-log');

  try {
    void fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: true,
    }).catch(() => {
      // Never surface telemetry errors to the learner
    });
  } catch {
    // Best-effort fire-and-forget telemetry
  }
}

/**
 * Capture Clerk script load failures (e.g. failed_to_load_clerk_js) globally
 * and report them silently to Render backend logs.
 */
export function installClerkErrorReporter(): void {
  if (typeof window === 'undefined' || globalListenersInstalled) return;
  globalListenersInstalled = true;

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason as { message?: string; code?: string } | string | undefined;
    const msg = typeof reason === 'string' ? reason : reason?.message || '';
    const code = typeof reason === 'object' && reason?.code ? String(reason.code) : '';
    if (/clerk/i.test(msg) || /clerk/i.test(code)) {
      reportClientAuthLog({
        event: 'clerk_script_error',
        level: 'error',
        code: code || 'clerk_unhandled_rejection',
        message: msg || 'Unhandled Clerk promise rejection',
      });
    }
  });

  window.addEventListener('error', (event) => {
    const msg = String(event.message || '');
    const src = String(event.filename || '');
    if (/clerk/i.test(msg) || /clerk/i.test(src)) {
      reportClientAuthLog({
        event: 'clerk_script_error',
        level: 'error',
        code: 'clerk_runtime_error',
        message: msg || `Clerk script error from ${src}`,
      });
    }
  });
}
