import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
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

    fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/exam/quota')) {
        return new Response(
          JSON.stringify({
            success: true,
            quota: { limit: 3, used: 0, remaining: 3, isUnlimited: false, date: '2026-12-02', resetsAt: '2026-12-03T00:00:00.000Z' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          success: true,
          data: {
            text: 'Chapter 1: Getting started with MySQL.',
            fileName: 'MySQLNotesForProfessionals.pdf',
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('sends POST /api/documents/extract-text and attaches .pdf and .docx files without error', async () => {
    render(
      <Page1Studio
        user={clerkMappedUser}
        onExamStart={vi.fn()}
      />
    );

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    expect(fileInput).toBeTruthy();
    expect(fileInput.accept).toContain('.pdf');
    expect(fileInput.accept).toContain('.docx');
    expect(fileInput.accept).toContain('.txt');
    expect(fileInput.accept).not.toContain('.pptx');

    const pdfFile = new File(
      ['%PDF-1.4 mock mysql notes content'],
      'MySQLNotesForProfessionals.pdf',
      { type: 'application/pdf' }
    );
    const docxFile = new File(
      ['PK\x03\x04mock docx content'],
      'LectureNotes.docx',
      { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }
    );

    fireEvent.change(fileInput, { target: { files: [pdfFile, docxFile] } });

    await waitFor(() => {
      const extractCalls = fetchSpy.mock.calls.filter(([u]) => String(u).includes('/api/documents/extract-text'));
      expect(extractCalls).toHaveLength(2);
    });

    const extractCalls = fetchSpy.mock.calls.filter(([u]) => String(u).includes('/api/documents/extract-text'));
    expect((extractCalls[0][1]?.headers as Record<string, string>)?.Authorization).toMatch(/^Bearer .+/);

    expect(screen.queryByText(/Failed to extract text from/i)).not.toBeInTheDocument();
    expect(screen.getByText('MySQLNotesForProfessionals.pdf')).toBeInTheDocument();
    expect(screen.getByText('LectureNotes.docx')).toBeInTheDocument();
  });

  it('preloads the selected History material into the New Exam studio', () => {
    render(
      <Page1Studio
        user={clerkMappedUser}
        onExamStart={vi.fn()}
        initialMaterial={{
          id: 'history-file-1',
          name: 'MySQLNotesForProfessionals.pdf',
          size: 1024,
          type: 'application/pdf',
          mimeType: 'application/pdf',
          uploadedAt: new Date().toISOString(),
          contentSnippet: 'MySQL study material',
          fullContent: 'Chapter 1: Relational databases, tables, keys, and SQL queries.',
        }}
      />
    );

    expect(screen.getByDisplayValue('MySQLNotesForProfessionals')).toBeInTheDocument();
    expect(screen.getByText('MySQLNotesForProfessionals.pdf')).toBeInTheDocument();
    expect(screen.getByText(/Loaded from History & Study Materials/i)).toBeInTheDocument();
  });

  it('shows a paused notice when a .pptx file is dropped without calling backend extraction', async () => {
    render(
      <Page1Studio
        user={clerkMappedUser}
        onExamStart={vi.fn()}
      />
    );

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    const pptxFile = new File(['PK\x03\x04slides'], 'Deck.pptx', {
      type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    });

    fireEvent.change(fileInput, { target: { files: [pptxFile] } });

    await waitFor(() => {
      expect(screen.getByText(/PowerPoint uploads are temporarily paused/i)).toBeInTheDocument();
    });

    const extractCalls = fetchSpy.mock.calls.filter(([u]) => String(u).includes('/api/documents/extract-text'));
    expect(extractCalls).toHaveLength(0);
  });

  it('shows OCR progress and metadata for an image upload', async () => {
    let resolveExtraction: ((response: Response) => void) | undefined;
    fetchSpy.mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/exam/quota')) {
        return new Response(
          JSON.stringify({
            success: true,
            quota: { limit: 3, used: 0, remaining: 3, isUnlimited: false, date: '2026-12-02', resetsAt: '2026-12-03T00:00:00.000Z' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      return new Promise<Response>((resolve) => {
        resolveExtraction = resolve;
      });
    });

    render(
      <Page1Studio
        user={clerkMappedUser}
        onExamStart={vi.fn()}
      />
    );

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    const imageFile = new File(['png image bytes'], 'lecture.png', { type: 'image/png' });
    fireEvent.change(fileInput, { target: { files: [imageFile] } });

    expect(await screen.findByRole('status')).toHaveTextContent(/Extracting lecture\.png/i);

    resolveExtraction?.(new Response(
      JSON.stringify({
        success: true,
        data: {
          text: 'Cell division produces two genetically identical daughter cells.',
          method: 'gemini-vision-ocr',
          confidence: 0.93,
          pages: 1,
          warnings: [],
          processingTimeMs: 420,
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    ));

    expect(await screen.findByText('[OCR]')).toBeInTheDocument();
    expect(screen.getByText('93%')).toBeInTheDocument();
  });

  it('shows the backend low-yield error without attaching an unreadable image', async () => {
    fetchSpy.mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/exam/quota')) {
        return new Response(JSON.stringify({ success: true, quota: { limit: 3, used: 0, remaining: 3, isUnlimited: false } }), { status: 200 });
      }
      return new Response(
        JSON.stringify({ success: false, error: 'Could not detect readable text in this image or scanned PDF.' }),
        { status: 422, headers: { 'Content-Type': 'application/json' } },
      );
    });

    render(
      <Page1Studio
        user={clerkMappedUser}
        onExamStart={vi.fn()}
      />
    );

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    const imageFile = new File(['blank image bytes'], 'blank.jpg', { type: 'image/jpeg' });
    fireEvent.change(fileInput, { target: { files: [imageFile] } });

    expect(await screen.findByText(/Could not detect readable text/i)).toBeInTheDocument();
    expect(screen.queryByText('blank.jpg')).not.toBeInTheDocument();
  });

  it('displays an informational notice when extracted OCR text is a short topic outline', async () => {
    fetchSpy.mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/exam/quota')) {
        return new Response(JSON.stringify({ success: true, quota: { limit: 3, used: 0, remaining: 3, isUnlimited: false } }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          success: true,
          data: {
            text: '- Introduction to OOP:\n  - Encapsulation\n  - Abstraction\n  - Inheritance\n  - Polymorphism',
            method: 'gemini-vision-ocr',
            confidence: 0.93,
            pages: 1,
            warnings: [],
            processingTimeMs: 310,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    render(
      <Page1Studio
        user={clerkMappedUser}
        onExamStart={vi.fn()}
      />
    );

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    const outlineImg = new File(['jpeg bytes'], 'outline.jpeg', { type: 'image/jpeg' });
    fireEvent.change(fileInput, { target: { files: [outlineImg] } });

    expect(await screen.findByText(/Topic outline detected/i)).toBeInTheDocument();
  });

  it('enforces a maximum of 3 study materials at a time', async () => {
    fetchSpy.mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/exam/quota')) {
        return new Response(
          JSON.stringify({ success: true, quota: { limit: 3, used: 0, remaining: 3, isUnlimited: false } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          success: true,
          data: {
            text: 'Detailed study notes covering core concepts and examples for exam preparation.',
            method: 'plain-text',
            confidence: 1,
            pages: 1,
            warnings: [],
            processingTimeMs: 40,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    render(
      <Page1Studio
        user={clerkMappedUser}
        onExamStart={vi.fn()}
      />
    );

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    const files = [
      new File(['notes 1'], 'chapter1.txt', { type: 'text/plain' }),
      new File(['notes 2'], 'chapter2.txt', { type: 'text/plain' }),
      new File(['notes 3'], 'chapter3.txt', { type: 'text/plain' }),
      new File(['notes 4'], 'chapter4.txt', { type: 'text/plain' }),
    ];

    fireEvent.change(fileInput, { target: { files } });

    expect(await screen.findByText(/You can attach up to 3 study materials at a time/i)).toBeInTheDocument();
    expect(screen.getByText('chapter1.txt')).toBeInTheDocument();
    expect(screen.getByText('chapter2.txt')).toBeInTheDocument();
    expect(screen.getByText('chapter3.txt')).toBeInTheDocument();
    expect(screen.queryByText('chapter4.txt')).not.toBeInTheDocument();
    expect(screen.getByText('3/3 files')).toBeInTheDocument();

    const extractCalls = fetchSpy.mock.calls.filter(([u]) => String(u).includes('/api/documents/extract-text'));
    expect(extractCalls).toHaveLength(3);
  });

  it('allows regular users up to 50 MB per file and blocks files above 50 MB', async () => {
    fetchSpy.mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/exam/quota')) {
        return new Response(
          JSON.stringify({
            success: true,
            quota: { limit: 3, used: 0, remaining: 3, isUnlimited: false, maxMaterials: 3, maxFileSizeMb: 50 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          success: true,
          data: {
            text: 'Medium textbook chapter covering operating systems scheduling algorithms.',
            method: 'plain-text',
            confidence: 1,
            pages: 1,
            warnings: [],
            processingTimeMs: 40,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    render(<Page1Studio user={clerkMappedUser} onExamStart={vi.fn()} />);

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    const twentyMbFile = new File(['notes'], 'twenty_mb.txt', { type: 'text/plain' });
    Object.defineProperty(twentyMbFile, 'size', { value: 20 * 1024 * 1024 });

    const fiftyOneMbFile = new File(['notes'], 'fifty_one_mb.txt', { type: 'text/plain' });
    Object.defineProperty(fiftyOneMbFile, 'size', { value: 51 * 1024 * 1024 });

    fireEvent.change(fileInput, { target: { files: [twentyMbFile, fiftyOneMbFile] } });

    expect(await screen.findByText('twenty_mb.txt')).toBeInTheDocument();
    expect(await screen.findByText(/fifty_one_mb\.txt is larger than 50 MB/i)).toBeInTheDocument();
    expect(screen.queryByText('fifty_one_mb.txt')).not.toBeInTheDocument();
  });

  it('exempts admin accounts from the 3-material cap and 50 MB limit (up to 100 MB)', async () => {
    const adminUser = {
      ...clerkMappedUser,
      id: 'user_admin_1',
      email: 'adeoyeopeyemi951@gmail.com',
    } as unknown as User;

    fetchSpy.mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/exam/quota')) {
        return new Response(
          JSON.stringify({
            success: true,
            quota: { limit: null, used: 0, remaining: null, isUnlimited: true, maxMaterials: null, maxFileSizeMb: 100 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          success: true,
          data: {
            text: 'Admin study notes covering distributed systems and consensus protocols.',
            method: 'plain-text',
            confidence: 1,
            pages: 1,
            warnings: [],
            processingTimeMs: 30,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    render(<Page1Studio user={adminUser} onExamStart={vi.fn()} />);

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    const files = [1, 2, 3, 4].map((n) => {
      const f = new File([`admin notes ${n}`], `admin_ch${n}.txt`, { type: 'text/plain' });
      Object.defineProperty(f, 'size', { value: 60 * 1024 * 1024 });
      return f;
    });

    fireEvent.change(fileInput, { target: { files } });

    expect(await screen.findByText('admin_ch4.txt')).toBeInTheDocument();
    expect(screen.getByText('4 files attached')).toBeInTheDocument();
    expect(screen.queryByText(/up to 3 study materials/i)).not.toBeInTheDocument();

    const extractCalls = fetchSpy.mock.calls.filter(([u]) => String(u).includes('/api/documents/extract-text'));
    expect(extractCalls).toHaveLength(4);
  });
});
