import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { Page5Marketplace } from './Page5Marketplace';
import * as marketplaceApi from '../../services/marketplaceApi';

vi.mock('../../services/marketplaceApi', () => ({
  listMarketplaceExams: vi.fn(),
  startMarketplaceExam: vi.fn(),
}));

describe('Page5Marketplace loading skeletons', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('covers the total available exams counter with a moving shimmer skeleton while loading, then reveals the real total', async () => {
    let resolveRequest!: (value: marketplaceApi.MarketplaceListResponse) => void;
    const pendingPromise = new Promise<marketplaceApi.MarketplaceListResponse>((resolve) => {
      resolveRequest = resolve;
    });

    vi.mocked(marketplaceApi.listMarketplaceExams).mockReturnValue(pendingPromise);

    render(<Page5Marketplace onExamStart={vi.fn()} />);

    // While loading, never show misleading "0 exams available"
    expect(screen.getByTestId('marketplace-total-skeleton')).toBeInTheDocument();
    expect(screen.queryByTestId('marketplace-total-count')).not.toBeInTheDocument();
    expect(screen.queryByText(/0 exams available/i)).not.toBeInTheDocument();

    // Moving shimmer skeleton cards are rendered
    const gridSkeleton = screen.getByTestId('marketplace-loading-skeleton');
    expect(gridSkeleton).toHaveAttribute('aria-busy', 'true');
    expect(gridSkeleton.querySelectorAll('.somma-skeleton').length).toBeGreaterThanOrEqual(18);

    // Resolve API with 2 exams
    resolveRequest({
      exams: [
        {
          id: 'exam-1',
          title: 'Data Structures and Algorithms',
          courseCode: 'CSC 301',
          courseTitle: 'Data Structures and Algorithms',
          description: 'Exam covering 2 topic(s)',
          type: 'OBJECTIVE',
          difficulty: 'medium',
          numQuestions: 10,
          timeLimit: 15,
          topics: ['Binary Trees', 'Graphs'],
          creatorDisplayName: 'Adeoye',
          creatorAvatarSeed: 'Adeoye',
          attemptCount: 4,
          createdAt: '2026-12-31T10:00:00.000Z',
        },
      ],
      pagination: { page: 1, limit: 24, total: 12, totalPages: 1 },
    });

    await waitFor(() => {
      expect(screen.getByTestId('marketplace-total-count')).toHaveTextContent('12 exams available');
    });
    expect(screen.queryByTestId('marketplace-total-skeleton')).not.toBeInTheDocument();
    expect(screen.queryByTestId('marketplace-loading-skeleton')).not.toBeInTheDocument();
    expect(screen.getByText('Data Structures and Algorithms')).toBeInTheDocument();
  });
});
