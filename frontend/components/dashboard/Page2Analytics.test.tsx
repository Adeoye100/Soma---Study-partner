import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import Page2Analytics from './Page2Analytics';
import { Difficulty, ExamResult, ExamType, TimeIntensity } from '../../types';
import * as geminiService from '../../services/geminiService';

// Recharts ResponsiveContainer relies on ResizeObserver / non-zero bounding box in jsdom
vi.mock('recharts', async () => {
  const actual = await vi.importActual<typeof import('recharts')>('recharts');
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: React.ReactNode }) => (
      <div data-testid="responsive-container">{children}</div>
    ),
  };
});

describe('Page2Analytics real-data telemetry', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('shows honest empty metrics with zero templated fallback numbers when no activity exists', async () => {
    vi.spyOn(geminiService, 'getExamHistory').mockResolvedValue([]);

    render(<Page2Analytics history={[]} />);

    await waitFor(() => {
      expect(screen.getByText('[Live Data]')).toBeInTheDocument();
    });

    expect(screen.getByText(/0 Days Active Streak/i)).toBeInTheDocument();
    expect(screen.getByText(/0 study checkpoints completed/i)).toBeInTheDocument();
    expect(screen.getByText(/No completed exams yet/i)).toBeInTheDocument();
    expect(screen.getByText(/No evaluated topics yet/i)).toBeInTheDocument();

    // Ensure none of the old hardcoded/synthetic demo strings exist
    expect(screen.queryByText(/2,731/)).not.toBeInTheDocument();
    expect(screen.queryByText(/November 2024/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/\+5\.4%/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Data Structures/i)).not.toBeInTheDocument();
  });

  it('aggregates real local history, backend exam history, uploaded materials, and focus sessions', async () => {
    const todayIso = new Date().toISOString();

    localStorage.setItem(
      'soma_uploaded_files',
      JSON.stringify([
        {
          id: 'upload-1',
          name: 'OOP_Outline.jpeg',
          size: 49000,
          type: 'image/jpeg',
          uploadedAt: todayIso,
          contentSnippet: 'Introduction to OOP',
          fullContent: 'Introduction to OOP',
          method: 'gemini-vision-ocr',
        },
      ])
    );

    localStorage.setItem(
      'soma_focus_sessions',
      JSON.stringify([
        {
          id: 'focus-1',
          completedAt: todayIso,
          durationSeconds: 1500,
          mode: 'focus',
          goal: 'Review Polymorphism',
        },
      ])
    );

    vi.spyOn(geminiService, 'getExamHistory').mockResolvedValue([
      {
        id: 'remote-res-1',
        examId: 'remote-exam-1',
        title: 'Operating Systems Midterm',
        subject: 'Operating Systems',
        type: 'OBJECTIVE',
        difficulty: 'medium',
        score: 80,
        percentage: 80,
        passed: true,
        timeTaken: 300,
        correctAnswers: 8,
        totalQuestions: 10,
        dateTaken: todayIso,
        evaluations: [
          { score: 10, isCorrect: true, topic: 'Processes', feedback: 'Correct!' },
          { score: 6, isCorrect: false, topic: 'Scheduling', feedback: 'Review round-robin.' },
        ],
      },
    ]);

    const localHistory: ExamResult[] = [
      {
        questions: [{ id: 'q1', examId: 'local-exam-1', question: 'What is Encapsulation?', topic: 'OOP' }],
        userAnswers: ['Bundling state and behavior'],
        evaluations: [{ score: 10, isCorrect: true, feedback: 'Correct!', topic: 'OOP' }],
        timeTaken: 120,
        score: 100,
        totalQuestions: 1,
        date: todayIso,
        config: {
          title: 'OOP Foundations Exam',
          topics: 'OOP',
          type: ExamType.OBJECTIVE,
          difficulty: Difficulty.INTERMEDIATE,
          intensity: TimeIntensity.MODERATE,
          numQuestions: 1,
        },
      },
    ];

    render(<Page2Analytics history={localHistory} />);

    await waitFor(() => {
      expect(screen.getByText('[Live Data]')).toBeInTheDocument();
    });

    // Average of 100% (local) and 80% (backend) = 90%
    expect(screen.getByText('90%')).toBeInTheDocument();
    // Peak benchmark = 100%
    expect(screen.getByText('100%')).toBeInTheDocument();
    // 1 local question + 10 backend questions = 11 questions across 2 exams
    expect(screen.getByText('11')).toBeInTheDocument();
    expect(screen.getAllByText(/Across 2 completed exams/i).length).toBeGreaterThanOrEqual(1);
    // Active today = 1 Day Active Streak
    expect(screen.getByText(/1 Day Active Streak/i)).toBeInTheDocument();
    // Activity timeline includes real exam, uploaded file, and focus session
    expect(screen.getByText(/Completed "OOP Foundations Exam"/i)).toBeInTheDocument();
    expect(screen.getByText(/Completed "Operating Systems Midterm"/i)).toBeInTheDocument();
    expect(screen.getByText(/Uploaded study material "OOP_Outline\.jpeg"/i)).toBeInTheDocument();
    expect(screen.getByText(/Deep Focus: Review Polymorphism/i)).toBeInTheDocument();
  });
});
