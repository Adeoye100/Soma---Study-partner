const TECHNICAL_ERROR_PATTERNS = [
  /http error/i,
  /internal server error/i,
  /socket hang up/i,
  /econnrefused|enotfound|etimedout|econnreset/i,
  /failed to fetch|networkerror|load failed/i,
  /unexpected token|syntaxerror|typeerror|referenceerror/i,
  /json preview|parse error|at position \d+/i,
  /openrouter|gemini failed|ai service error|pdftoppm|poppler|multer|supabase|postgrest/i,
  /request failed:\s*5\d\d/i,
  /extraction failed \(5\d\d\)/i,
  /\n\s*at\s+\S+/i,
];

/**
 * Ensures technical, verbose, or provider-specific error messages stay on the
 * server logs and never surface to the user interface.
 */
export function toUserFriendlyError(error: unknown, fallback: string): string {
  const raw =
    typeof error === 'string'
      ? error.trim()
      : error instanceof Error && typeof error.message === 'string'
        ? error.message.trim()
        : '';

  if (!raw || raw.length > 220) {
    return fallback;
  }

  if (TECHNICAL_ERROR_PATTERNS.some((pattern) => pattern.test(raw))) {
    return fallback;
  }

  return raw;
}
