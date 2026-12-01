import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { User } from '@supabase/supabase-js';
import Page1Studio from './Page1Studio';
import { supabase } from '../../services/supabase';

// Simulate Clerk being authenticated (the real auth provider in the app)
vi.mock('@clerk/react', () => ({
  useAuth: () => ({
    isLoaded: true,
    isSignedIn: true,
    getToken: vi.fn().mockResolvedValue('clerk_test_jwt_token'),
  }),
  useUser: () => ({
    isLoaded: true,
    user: { id: 'user_clerk_123', fullName: 'Adeoye Opeyemi' },
  }),
}));

describe('Page1Studio file upload (Clerk-authenticated user)', () => {
  const clerkMappedUser = {
    id: 'user_clerk_123',
    email: 'adeoye@example.com',
    user_metadata: { full_name: 'Adeoye Opeyemi' },
    app_metadata: { provider: 'clerk' },
    aud: 'authenticated',
    created_at: new Date().toISOString(),
  } as unknown as User;

  let fetchSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.spyOn(supabase.auth, 'getSession').mockResolvedValue({
      data: { session: null },
      error: null,
    });

    fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          success: true,
          data: {
            text: 'Chapter 1: Getting started with MySQL.',
            fileName: 'MySQLNotesForProfessionals.pdf',
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('sends POST /api/documents/extract-text and attaches MySQLNotesForProfessionals.pdf without error', async () => {
    render(
      <Page1Studio
        user={clerkMappedUser}
        onExamStart={vi.fn()}
      />
    );

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    expect(fileInput).toBeTruthy();

    const pdfFile = new File(
      ['%PDF-1.4 mock mysql notes content'],
      'MySQLNotesForProfessionals.pdf',
      { type: 'application/pdf' }
    );

    fireEvent.change(fileInput, { target: { files: [pdfFile] } });

    await waitFor(() => {
      // Must actually reach the backend upload endpoint
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    const [url, init] = fetchSpy.mock.calls[0];
    expect(String(url)).toContain('/api/documents/extract-text');
    expect((init?.headers as Record<string, string>)?.Authorization).toMatch(/^Bearer .+/);

    // Must not show the generic failure message and must attach the file chip
    expect(screen.queryByText(/Failed to extract text from MySQLNotesForProfessionals\.pdf/i)).not.toBeInTheDocument();
    expect(screen.getByText('MySQLNotesForProfessionals.pdf')).toBeInTheDocument();
  });
});
