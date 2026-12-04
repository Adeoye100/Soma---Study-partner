import { describe, expect, it } from 'vitest';
import { toUserFriendlyError } from '../utils/errorMessages';

describe('toUserFriendlyError', () => {
  it('masks verbose technical and provider errors behind a calm fallback', () => {
    const fallback = 'Unable to generate your exam right now. Please try again in a moment.';

    expect(
      toUserFriendlyError(
        new Error('Gemini failed after 2 attempts. Last error: AI Service error: HTTP Error: 402 - {"error":{"message":"OpenRouter credits"}}'),
        fallback
      )
    ).toBe(fallback);

    expect(toUserFriendlyError(new Error('Error: socket hang up'), fallback)).toBe(fallback);
    expect(toUserFriendlyError(new Error('Failed to fetch'), fallback)).toBe(fallback);
    expect(toUserFriendlyError(new Error('SyntaxError: Unexpected token < in JSON'), fallback)).toBe(fallback);
  });

  it('preserves concise user-actionable messages', () => {
    const fallback = 'Something went wrong.';
    expect(
      toUserFriendlyError(
        new Error('You have reached your daily limit of 3 exams. Your quota resets at midnight UTC.'),
        fallback
      )
    ).toBe('You have reached your daily limit of 3 exams. Your quota resets at midnight UTC.');
  });
});
