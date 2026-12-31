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
      className={`inline-flex h-8 items-center gap-1.5 rounded-none border px-3 text-xs font-medium transition-[color,background-color,border-color,transform] duration-150 ease-ui active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring touch-manipulation ${
        isPinned
          ? 'border-primary bg-surface-2 text-text-1 font-semibold'
          : 'border-border bg-surface-1 text-text-2 hover:border-foreground/40 hover:bg-surface-2 hover:text-text-1'
      } ${className}`}
    >
      <span className="t-icon-swap size-3.5" data-state={isPinned ? 'b' : 'a'} aria-hidden="true">
        <span className="t-icon" data-icon="a">
          <Pin className="size-3.5" fill="none" />
        </span>
        <span className="t-icon" data-icon="b">
          <Pin className="size-3.5" fill="currentColor" />
        </span>
      </span>
      <span>{isPinned ? 'Pinned' : 'Pin'}</span>
    </button>
  );
};

export default QuestionPinButton;
