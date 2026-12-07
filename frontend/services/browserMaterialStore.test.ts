import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clearSessionMaterialStoreForTesting,
  deleteBrowserMaterial,
  hydrateMaterialContent,
  INLINE_TEXT_MAX_CHARS,
  LOCAL_INDEX_KEY,
  saveBrowserMaterial,
} from '../utils/browserMaterialStore';
import type { UploadedFileRecord } from '../components/dashboard/types';

describe('browserMaterialStore', () => {
  afterEach(() => {
    clearSessionMaterialStoreForTesting();
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('keeps localStorage lightweight for large materials while hydrating full text from browser storage', async () => {
    const bigText = 'A'.repeat(INLINE_TEXT_MAX_CHARS + 5000);
    const record: UploadedFileRecord = {
      id: 'big-mat-1',
      name: 'Large_Textbook.pdf',
      size: 42 * 1024 * 1024,
      type: 'application/pdf',
      uploadedAt: new Date().toISOString(),
      contentSnippet: 'Large textbook preview...',
      fullContent: bigText,
      replicaId: 'replica-abc',
      compressedBytes: 1200,
    };

    const rawFile = new Blob(['binary pdf bytes'], { type: 'application/pdf' });
    await saveBrowserMaterial(record, rawFile);

    const indexRaw = localStorage.getItem(LOCAL_INDEX_KEY);
    expect(indexRaw).toBeTruthy();
    const indexList = JSON.parse(indexRaw!) as UploadedFileRecord[];
    expect(indexList).toHaveLength(1);
    // Oversized text is omitted from localStorage so the ~5 MB localStorage quota is never exceeded
    expect(indexList[0].fullContent).toBeUndefined();
    expect(indexList[0].storedInBrowser).toBe(true);

    // Hydrating restores the full text from browser storage
    const hydrated = await hydrateMaterialContent(indexList[0]);
    expect(hydrated.fullContent).toBe(bigText);
  });

  it('falls back to the compressed database replica when browser storage has been cleared', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          success: true,
          replica: {
            id: 'replica-cloud-1',
            extractedText: 'Restored study notes from compressed database replica.',
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const recordWithoutLocalText: UploadedFileRecord = {
      id: 'replica_replica-cloud-1',
      name: 'Synced_Notes.pdf',
      size: 12 * 1024 * 1024,
      type: 'application/pdf',
      uploadedAt: new Date().toISOString(),
      contentSnippet: 'Restored study notes...',
      replicaId: 'replica-cloud-1',
      compressedBytes: 512,
      storedInBrowser: false,
    };

    const hydrated = await hydrateMaterialContent(recordWithoutLocalText, 'test_jwt_token');
    expect(hydrated.fullContent).toBe('Restored study notes from compressed database replica.');
    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/documents/replicas/replica-cloud-1',
      expect.objectContaining({
        method: 'GET',
        headers: { Authorization: 'Bearer test_jwt_token' },
      })
    );

    await deleteBrowserMaterial(recordWithoutLocalText.id, 'replica-cloud-1', 'test_jwt_token');
    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/documents/replicas/replica-cloud-1',
      expect.objectContaining({ method: 'DELETE' })
    );
  });
});
