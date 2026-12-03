import { Question } from '../types';

const PINNED_QUESTIONS_STORAGE_KEY = 'somma_pinned_questions';

export interface PinnedQuestion {
  id: string;
  question: string;
  answer: string;
  topic: string;
  options?: string[];
  sourceTitle?: string;
  pinnedAt: string;
}

const isPinnedQuestion = (value: unknown): value is PinnedQuestion => {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<PinnedQuestion>;
  return (
    typeof candidate.id === 'string' &&
    typeof candidate.question === 'string' &&
    typeof candidate.answer === 'string' &&
    typeof candidate.topic === 'string' &&
    typeof candidate.pinnedAt === 'string'
  );
};

export const getQuestionPinId = (question: Pick<Question, 'id' | 'question' | 'topic' | 'correctAnswer'>): string => {
  if (question.id) return `question:${question.id}`;

  let hash = 2166136261;
  const source = `${question.question}\u0000${question.topic}\u0000${question.correctAnswer}`;
  for (let index = 0; index < source.length; index += 1) {
    hash ^= source.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }

  return `question:${(hash >>> 0).toString(16)}`;
};

export const loadPinnedQuestions = (): PinnedQuestion[] => {
  try {
    const saved = localStorage.getItem(PINNED_QUESTIONS_STORAGE_KEY);
    if (!saved) return [];

    const parsed: unknown = JSON.parse(saved);
    return Array.isArray(parsed) ? parsed.filter(isPinnedQuestion) : [];
  } catch {
    return [];
  }
};

const savePinnedQuestions = (questions: PinnedQuestion[]): void => {
  try {
    localStorage.setItem(PINNED_QUESTIONS_STORAGE_KEY, JSON.stringify(questions));
  } catch {
    // Ignore storage errors so pinning never interrupts an exam.
  }
};

export const createPinnedQuestion = (question: Question, sourceTitle?: string): PinnedQuestion => ({
  id: getQuestionPinId(question),
  question: question.question,
  answer: question.correctAnswer || 'No answer available.',
  topic: question.topic || 'General',
  options: question.options,
  sourceTitle,
  pinnedAt: new Date().toISOString(),
});

export const isQuestionPinned = (question: Question): boolean => {
  const id = getQuestionPinId(question);
  return loadPinnedQuestions().some((item) => item.id === id);
};

export const togglePinnedQuestion = (question: Question, sourceTitle?: string): boolean => {
  const current = loadPinnedQuestions();
  const id = getQuestionPinId(question);
  const alreadyPinned = current.some((item) => item.id === id);
  const next = alreadyPinned
    ? current.filter((item) => item.id !== id)
    : [createPinnedQuestion(question, sourceTitle), ...current];

  savePinnedQuestions(next);
  return !alreadyPinned;
};

export const removePinnedQuestion = (id: string): PinnedQuestion[] => {
  const next = loadPinnedQuestions().filter((item) => item.id !== id);
  savePinnedQuestions(next);
  return next;
};
