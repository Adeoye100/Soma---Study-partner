import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import Page3History from './Page3History';

describe('Page3History uploaded material actions', () => {
  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it('passes the selected uploaded material to the New Exam handoff', async () => {
    const file = {
      id: 'history-file-1',
      name: 'MySQLNotesForProfessionals.pdf',
      size: 1024,
      type: 'application/pdf',
      uploadedAt: new Date().toISOString(),
      contentSnippet: 'MySQL study material',
      fullContent: 'Chapter 1: Relational databases, tables, keys, and SQL queries.',
    };
    const onStartNewExam = vi.fn();

    localStorage.setItem('soma_uploaded_files', JSON.stringify([file]));

    render(
      <Page3History
        history={[]}
        onViewResult={vi.fn()}
        onClearHistory={vi.fn()}
        onStartNewExam={onStartNewExam}
      />
    );

    fireEvent.click(await screen.findByRole('button', { name: /Uploaded Materials \(1\)/i }));
    fireEvent.click(await screen.findByRole('button', { name: /Generate Exam/i }));

    expect(onStartNewExam).toHaveBeenCalledWith(file);
  });
});
