import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { generateExam } from './geminiService';
import { registerAuthTokenGetter } from './authToken';
import { Difficulty, ExamType, TimeIntensity } from '../types';

describe('geminiService.generateExam throttle & error handling', () => {
  const sampleConfig = {
    title: 'MySQL Assessment',
    topics: 'MySQL Indexing',
    type: ExamType.OBJECTIVE,
    difficulty: Difficulty.INTERMEDIATE,
    intensity: TimeIntensity.MODERATE,
    numQuestions: 5,
  };

  const sampleMaterials = [
    { name: 'MySQLNotesForProfessionals.pdf', content: 'InnoDB supports ACID transactions.', mimeType: 'application/pdf' },
  ];

  beforeEach(() => {
    registerAuthTokenGetter(async () => 'clerk_test_jwt_token');
  });

  afterEach(() => {
    registerAuthTokenGetter(null);
    vi.restoreAllMocks();
  });

  it('succeeds on HTTP 201 even when X-Throttle-Remaining is 0 (production 1-req window)', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          exam: { id: 'mem-1', title: 'MySQL Assessment' },
          questions: [{ id: 'q-1', question: 'What is InnoDB?', options: ['A', 'B'] }],
        }),
        {
          status: 201,
          headers: {
            'Content-Type': 'application/json',
            'x-throttle-remaining': '0',
            'x-throttle-reset': String(Math.floor(Date.now() / 1000) + 15),
          },
        }
      )
    );

    const questions = await generateExam(sampleConfig, sampleMaterials);
    expect(questions).toHaveLength(1);
    expect(questions[0].examId).toBe('mem-1');
  });

  it('surfaces real backend error on HTTP 500 instead of false Too many requests when X-Throttle-Remaining is 0', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({ error: 'Exam generation failed', message: 'Upstream AI provider unavailable' }),
        {
          status: 500,
          headers: {
            'Content-Type': 'application/json',
            'x-throttle-remaining': '0',
            'x-throttle-reset': String(Math.floor(Date.now() / 1000) + 15),
          },
        }
      )
    );

    await expect(generateExam(sampleConfig, sampleMaterials)).rejects.toThrow('Upstream AI provider unavailable');
  });

  it('throws throttle error when server genuinely responds with HTTP 429', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({ message: 'Too many requests. Please wait 15 seconds before making another request.' }),
        {
          status: 429,
          headers: {
            'Content-Type': 'application/json',
            'x-throttle-remaining': '0',
            'x-throttle-reset': String(Math.floor(Date.now() / 1000) + 15),
          },
        }
      )
    );

    await expect(generateExam(sampleConfig, sampleMaterials)).rejects.toThrow(
      /moving a little fast|wait a moment/i
    );
  });
});
