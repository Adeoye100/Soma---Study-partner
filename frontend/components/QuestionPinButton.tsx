import React, { useEffect, useState } from 'react';
import { Pin } from 'lucide-react';
import { Question } from '../types';
import { isQuestionPinned, togglePinnedQuestion } from '../services/pinnedQuestions';

interface QuestionPinButtonProps {
  question: Question;
  sourceTitle?: string;
  resolvedAnswer?: string;
  className?: string;
}

const QuestionPinButton: React.FC<QuestionPinButtonProps> = ({
  question,
  sourceTitle,
  resolvedAnswer,
  className = '',
}) => {
  const [isPinned, setIsPinned] = useState(() => isQuestionPinned(question));

  useEffect(() => {
    setIsPinned(isQuestionPinned(question));
  }, [question]);

  const handleToggle = () => {
    setIsPinned(togglePinnedQuestion(question, sourceTitle, resolvedAnswer));
  };

  return (
    <button
      type="button"
      onClick={handleToggle}
      aria-pressed={isPinned}
      aria-label={isPinned ? 'Unpin question' : 'Pin question to Knowledge Vault'}
      title={isPinned ? 'Remove question from Knowledge Vault' : 'Pin question to Knowledge Vault'}
      className={`inline-flex items-center gap-1.5 border border-border px-2.5 py-1.5 text-xs font-medium text-text-2 transition-colors hover:bg-surface-2 hover:text-text-1 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring ${className}`}
    >
      <Pin className="size-3.5" fill={isPinned ? 'currentColor' : 'none'} aria-hidden="true" />
      <span>{isPinned ? 'Pinned' : 'Pin question'}</span>
    </button>
  );
};

export default QuestionPinButton;
