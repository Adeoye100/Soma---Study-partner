import { describe, expect, it } from 'vitest';
import { humanizeError, toUserFriendlyError } from '../utils/errorMessages';

describe('toUserFriendlyError & humanizeError', () => {
  it('masks verbose technical and provider errors behind plain human messages', () => {
    const fallback = 'We could not create your exam right now. Wait a moment and try again.';

    expect(
      toUserFriendlyError(
        new Error('Gemini failed after 2 attempts. Last error: AI Service error: HTTP Error: 402 - {"error":{"message":"OpenRouter credits"}}'),
        fallback
      )
    ).toBe(fallback);

    expect(toUserFriendlyError(new Error('SyntaxError: Unexpected token < in JSON'), fallback)).toBe(fallback);
    expect(toUserFriendlyError(new Error('Error: socket hang up'), fallback)).toBe(
      'We could not reach the server. Check your internet connection and try again.'
    );
    expect(toUserFriendlyError(new Error('Failed to fetch'), fallback)).toBe(
      'We could not reach the server. Check your internet connection and try again.'
    );
  });

  it('translates common technical scenarios into everyday language', () => {
    expect(humanizeError(new Error('TokenExpiredError: jwt expired'), 'auth_signin')).toBe(
      'Your session has expired. Please sign in again.'
    );
    expect(humanizeError(new Error('Too many requests (rate limit exceeded)'), 'exam_generate')).toBe(
      'You are moving a little fast. Wait a moment and try again.'
    );
    expect(humanizeError(new Error('NotAllowedError: Permission denied'), 'camera')).toBe(
      'We could not access your camera. Check your browser camera permission and try again.'
    );
    expect(humanizeError(new Error('pdftoppm exited with code 1'), 'file_upload')).toBe(
      'We could not read that file. Try a different file or a clearer photo.'
    );
  });

  it('preserves concise user-actionable messages and strips em dashes and robotic prefixes', () => {
    const fallback = 'Something went wrong.';
    expect(
      toUserFriendlyError(
        new Error('You have used all 3 exams for today. Your daily limit resets at midnight UTC.'),
        fallback
      )
    ).toBe('You have used all 3 exams for today. Your daily limit resets at midnight UTC.');

    expect(
      toUserFriendlyError('Error: File is too big \u2014 try a smaller copy.', fallback)
    ).toBe('File is too big, try a smaller copy.');
  });
});
