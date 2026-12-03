import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import QuestionPinButton from './QuestionPinButton';
import { Question } from '../types';

const question: Question = {
  question: 'What does ACID stand for?',
  correctAnswer: 'Atomicity, Consistency, Isolation, and Durability.',
  topic: 'Databases',
};

describe('QuestionPinButton', () => {
  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it('pins and unpins a question without changing its surrounding view', () => {
    render(<QuestionPinButton question={question} sourceTitle="Database Fundamentals" />);

    const pinButton = screen.getByRole('button', { name: /Pin question to Knowledge Vault/i });
    fireEvent.click(pinButton);

    expect(screen.getByRole('button', { name: /Unpin question/i })).toHaveAttribute('aria-pressed', 'true');
    expect(JSON.parse(localStorage.getItem('somma_pinned_questions') || '[]')).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: /Unpin question/i }));
    expect(screen.getByRole('button', { name: /Pin question to Knowledge Vault/i })).toHaveAttribute('aria-pressed', 'false');
    expect(localStorage.getItem('somma_pinned_questions')).toBe('[]');
  });
});
