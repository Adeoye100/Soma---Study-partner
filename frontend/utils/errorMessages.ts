export type ErrorScenario =
  | 'exam_generate'
  | 'exam_evaluate'
  | 'file_upload'
  | 'auth_signin'
  | 'auth_signup'
  | 'auth_reset'
  | 'profile_update'
  | 'report_download'
  | 'camera'
  | 'network'
  | 'generic';

const SCENARIO_FALLBACKS: Record<ErrorScenario, string> = {
  exam_generate: 'We could not create your exam right now. Wait a moment and try again.',
  exam_evaluate: 'We could not grade your answers right now. Please try submitting again.',
  file_upload: 'We could not read that file. Try a different file or a clearer photo.',
  auth_signin: 'We could not sign you in. Check your email and password, then try again.',
  auth_signup: 'We could not create your account right now. Please try again in a moment.',
  auth_reset: 'We could not send the password reset link right now. Please try again.',
  profile_update: 'We could not save your name right now. Please try again.',
  report_download: 'We could not download your report right now. Please try again.',
  camera: 'We could not access your camera. Check your browser camera permission and try again.',
  network: 'We could not reach the server. Check your internet connection and try again.',
  generic: 'Something went wrong. Please try again in a moment.',
};

const TECHNICAL_ERROR_PATTERNS: RegExp[] = [
  /http error/i,
  /internal server error/i,
  /socket hang up/i,
  /econnrefused|enotfound|etimedout|econnreset|err_/i,
  /failed to fetch|networkerror|load failed|cors|aborted/i,
  /unexpected token|syntaxerror|typeerror|referenceerror|rangeerror/i,
  /json preview|parse error|at position \d+/i,
  /openrouter|gemini failed|ai service error|pdftoppm|poppler|multer|supabase|postgrest|clerk/i,
  /authorization header|bearer\s*<|malformed|mime type|base64|uuid|downstream|identity provider/i,
  /request body|invalid payload|status code|exception|undefined|null/i,
  /request failed:\s*[45]\d\d/i,
  /extraction failed \([45]\d\d\)/i,
  /\n\s*at\s+\S+/i,
];

const DIRECT_TRANSLATIONS: Array<{ pattern: RegExp; message: string }> = [
  {
    pattern: /failed to fetch|networkerror|load failed|socket hang up|econnrefused|enotfound|etimedout/i,
    message: SCENARIO_FALLBACKS.network,
  },
  {
    pattern: /tokenexpirederror|jwt expired|jwt malformed|token expired|invalid or expired|session has expired|invalid token|missing authorization/i,
    message: 'Your session has expired. Please sign in again.',
  },
  {
    pattern: /too many requests|rate limit/i,
    message: 'You are moving a little fast. Wait a moment and try again.',
  },
  {
    pattern: /notallowederror|permission denied|camera access denied/i,
    message: SCENARIO_FALLBACKS.camera,
  },
  {
    pattern: /notfounderror|no camera|requested device not found/i,
    message: 'We could not find a camera on this device. Connect a camera and try again.',
  },
];

/**
 * Turns any thrown error or API message into plain, non-technical human language
 * for the UI. Technical details stay in server logs.
 */
export function toUserFriendlyError(error: unknown, fallback: string): string {
  const raw =
    typeof error === 'string'
      ? error.trim()
      : error instanceof Error && typeof error.message === 'string'
        ? error.message.trim()
        : '';

  if (!raw) {
    return fallback;
  }

  for (const entry of DIRECT_TRANSLATIONS) {
    if (entry.pattern.test(raw)) {
      return entry.message;
    }
  }

  if (raw.length > 220 || TECHNICAL_ERROR_PATTERNS.some((pattern) => pattern.test(raw))) {
    return fallback;
  }

  // Strip em/en dashes and robotic prefixes so every UI error reads naturally
  return raw
    .replace(/\s*[\u2013\u2014]\s*/g, ', ')
    .replace(/^(error|failed):\s*/i, '')
    .trim() || fallback;
}

/**
 * Scenario-based wrapper around toUserFriendlyError with plain human defaults
 * for every user-facing flow in the app.
 */
export function humanizeError(error: unknown, scenario: ErrorScenario = 'generic'): string {
  return toUserFriendlyError(error, SCENARIO_FALLBACKS[scenario]);
}
