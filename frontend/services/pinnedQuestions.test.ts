import { afterEach, describe, expect, it } from 'vitest';
import {
  createPinnedQuestion,
  getQuestionPinId,
  loadPinnedQuestions,
  removePinnedQuestion,
  syncPinnedQuestionAnswers,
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

  it('backfills real answers for questions pinned during a live exam once evaluated', () => {
    const liveExamQuestion: Question = {
      id: 'clerk-q-42',
      question: 'Which OOP pillar lets subclasses override a shared method?',
      correctAnswer: '',
      topic: 'Polymorphism',
      options: ['Encapsulation', 'Polymorphism', 'Abstraction', 'Composition'],
    };

    // Pin during live exam before answer keys are revealed
    expect(togglePinnedQuestion(liveExamQuestion, 'OOP Exam')).toBe(true);
    expect(loadPinnedQuestions()[0].answer).toMatch(/submit this exam/i);

    // After exam submission, backend evaluation returns the real correctAnswer and explanation
    syncPinnedQuestionAnswers(
      [liveExamQuestion],
      [
        {
          score: 10,
          isCorrect: true,
          topic: 'Polymorphism',
          correctAnswer: 'Polymorphism',
          feedback: 'Correct! Polymorphism dispatches overridden methods by runtime type.',
        },
      ]
    );

    const updated = loadPinnedQuestions();
    expect(updated).toHaveLength(1);
    expect(updated[0].answer).toContain('Polymorphism');
    expect(updated[0].answer).toContain('runtime type');
  });
});
