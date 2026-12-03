import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import Page4Library from './Page4Library';
import { Question } from '../../types';
import { createPinnedQuestion } from '../../services/pinnedQuestions';

const question: Question = {
  question: 'What is a primary key?',
  correctAnswer: 'A column or set of columns that uniquely identifies each row.',
  topic: 'Databases',
};

describe('Page4Library pinned questions', () => {
  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it('shows a pinned question as a flip card and allows it to be removed', () => {
    localStorage.setItem('somma_pinned_questions', JSON.stringify([createPinnedQuestion(question, 'Database Fundamentals')]));

    render(<Page4Library />);

    expect(screen.getByText(question.question)).toBeInTheDocument();
    const card = screen.getByRole('button', { name: `Show answer: ${question.question}` });
    fireEvent.click(card);
    expect(screen.getByText(question.correctAnswer)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Unpin question' }));
    expect(screen.queryByText(question.question)).not.toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem('somma_pinned_questions') || '[]')).toHaveLength(0);
  });
});
