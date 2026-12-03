import { afterEach, describe, expect, it } from 'vitest';
import {
  createPinnedQuestion,
  getQuestionPinId,
  loadPinnedQuestions,
  removePinnedQuestion,
  togglePinnedQuestion,
} from './pinnedQuestions';
import { Question } from '../types';

const question: Question = {
  id: 'q-1',
  question: 'What is normalization in a relational database?',
  correctAnswer: 'Organizing data to reduce redundancy and improve integrity.',
  topic: 'Databases',
  options: ['Data normalization', 'Data duplication', 'Data deletion'],
};

describe('pinned questions', () => {
  afterEach(() => {
    localStorage.clear();
  });

  it('creates a stable vault record and toggles it in storage', () => {
    const pinned = createPinnedQuestion(question, 'Database Fundamentals');

    expect(pinned.id).toBe(getQuestionPinId(question));
    expect(pinned.answer).toBe(question.correctAnswer);
    expect(togglePinnedQuestion(question, 'Database Fundamentals')).toBe(true);
    expect(loadPinnedQuestions()).toHaveLength(1);
    expect(togglePinnedQuestion(question, 'Database Fundamentals')).toBe(false);
    expect(loadPinnedQuestions()).toHaveLength(0);
  });

  it('removes a pinned question by its vault id', () => {
    togglePinnedQuestion(question);
    expect(removePinnedQuestion(getQuestionPinId(question))).toEqual([]);
  });
});
