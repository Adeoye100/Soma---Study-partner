import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clearAllSessionMaterials,
  clearBrowserMaterialsForAccount,
  clearSessionMaterialStoreForTesting,
  deleteBrowserMaterial,
  getLocalIndexKey,
  hydrateMaterialContent,
  INLINE_TEXT_MAX_CHARS,
  listBrowserMaterials,
  MAX_LOCAL_INDEX_ENTRIES,
  saveBrowserMaterial,
} from '../utils/browserMaterialStore';
import type { UploadedFileRecord } from '../components/dashboard/types';

describe('browserMaterialStore', () => {
  afterEach(() => {
    clearSessionMaterialStoreForTesting();
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('keeps localStorage lightweight for large materials while hydrating full text from account-scoped browser storage', async () => {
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
    await saveBrowserMaterial(record, rawFile, 'acct_alice');

    const indexRaw = localStorage.getItem(getLocalIndexKey('acct_alice'));
    expect(indexRaw).toBeTruthy();
    const indexList = JSON.parse(indexRaw!) as UploadedFileRecord[];
    expect(indexList).toHaveLength(1);
    expect(indexList[0].fullContent).toBeUndefined();
    expect(indexList[0].storedInBrowser).toBe(true);

    const hydrated = await hydrateMaterialContent(indexList[0], undefined, 'acct_alice');
    expect(hydrated.fullContent).toBe(bigText);
  });

  it('isolates browser materials strictly across accounts on the same origin (NEW-01)', async () => {
    const aliceRecord: UploadedFileRecord = {
      id: 'shared-id-1',
      name: 'Alice_Private_Notes.pdf',
      size: 4096,
      type: 'application/pdf',
      uploadedAt: new Date().toISOString(),
      contentSnippet: 'Alice confidential exam prep',
      fullContent: 'Alice confidential full text',
    };

    await saveBrowserMaterial(aliceRecord, new Blob(['alice bytes']), 'acct_alice');

    // Bob cannot list or hydrate Alice's materials even with the same record ID
    const bobList = await listBrowserMaterials('acct_bob');
    expect(bobList).toHaveLength(0);

    const bobHydrated = await hydrateMaterialContent(
      { ...aliceRecord, fullContent: undefined },
      undefined,
      'acct_bob'
    );
    expect(bobHydrated.fullContent).toBeUndefined();

    // Deleting as Bob does not touch Alice's material
    await deleteBrowserMaterial('shared-id-1', undefined, undefined, 'acct_bob');
    const aliceList = await listBrowserMaterials('acct_alice');
    expect(aliceList).toHaveLength(1);
    expect(aliceList[0].name).toBe('Alice_Private_Notes.pdf');

    // Clearing session cache and Alice's account removes Alice's materials cleanly
    clearAllSessionMaterials();
    await clearBrowserMaterialsForAccount('acct_alice');
    expect(await listBrowserMaterials('acct_alice')).toHaveLength(0);
  });

  it('evicts aged records past the retention limit from browser storage (NEW-08)', async () => {
    for (let i = 0; i < MAX_LOCAL_INDEX_ENTRIES + 5; i++) {
      await saveBrowserMaterial(
        {
          id: `doc-${i}`,
          name: `Doc_${i}.txt`,
          size: 1024,
          type: 'text/plain',
          uploadedAt: new Date(Date.now() + i * 1000).toISOString(),
          contentSnippet: `Snippet ${i}`,
          fullContent: 'B'.repeat(INLINE_TEXT_MAX_CHARS + 100),
        },
        new Blob([`blob ${i}`]),
        'acct_retention'
      );
    }

    const list = await listBrowserMaterials('acct_retention');
    expect(list).toHaveLength(MAX_LOCAL_INDEX_ENTRIES);

    // Oldest evicted record (doc-0) is no longer recoverable from browser storage
    const evictedHydrated = await hydrateMaterialContent(
      {
        id: 'doc-0',
        name: 'Doc_0.txt',
        size: 1024,
        type: 'text/plain',
        uploadedAt: new Date().toISOString(),
        contentSnippet: 'Snippet 0',
      },
      undefined,
      'acct_retention'
    );
    expect(evictedHydrated.fullContent).toBeUndefined();
  });

  it('falls back to compressed replica and reports remote deletion failures accurately (NEW-07)', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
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
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ success: false, error: 'Not found' }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        })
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

    const hydrated = await hydrateMaterialContent(recordWithoutLocalText, 'test_jwt_token', 'acct_sync');
    expect(hydrated.fullContent).toBe('Restored study notes from compressed database replica.');
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringMatching(/\/api\/documents\/replicas\/replica-cloud-1$/),
      expect.objectContaining({
        method: 'GET',
        headers: { Authorization: 'Bearer test_jwt_token' },
      })
    );

    const deleteRes = await deleteBrowserMaterial(
      recordWithoutLocalText.id,
      'replica-cloud-1',
      'test_jwt_token',
      'acct_sync'
    );
    expect(deleteRes.localDeleted).toBe(true);
    expect(deleteRes.remoteDeleted).toBe(false);
  });

  it('prevents legacy unscoped localStorage records from leaking across account A/B switching and logout (M-04)', async () => {
    // Seed legacy pre-isolation unscoped storage key
    localStorage.setItem(
      'soma_uploaded_files',
      JSON.stringify([
        {
          id: 'legacy-1',
          name: 'Legacy_Unscoped_Notes.pdf',
          size: 2048,
          type: 'application/pdf',
          uploadedAt: new Date().toISOString(),
          contentSnippet: 'Legacy private content',
          fullContent: 'Legacy private full text',
        },
      ])
    );

    // Account A saves its own material
    await saveBrowserMaterial(
      {
        id: 'acct-a-doc',
        name: 'AccountA_Notes.pdf',
        size: 1024,
        type: 'application/pdf',
        uploadedAt: new Date().toISOString(),
        contentSnippet: 'Account A preview',
        fullContent: 'Account A secret text',
      },
      new Blob(['account A bytes']),
      'acct_A'
    );

    const listA = await listBrowserMaterials('acct_A');
    expect(listA.map((m) => m.id)).toEqual(['acct-a-doc']);

    // Switch to Account B: neither legacy unscoped data nor Account A data is visible
    clearAllSessionMaterials();
    const listB = await listBrowserMaterials('acct_B');
    expect(listB).toEqual([]);

    // Account B saves its own material; Account A still cannot see it after switching back
    await saveBrowserMaterial(
      {
        id: 'acct-b-doc',
        name: 'AccountB_Notes.pdf',
        size: 1024,
        type: 'application/pdf',
        uploadedAt: new Date().toISOString(),
        contentSnippet: 'Account B preview',
        fullContent: 'Account B secret text',
      },
      new Blob(['account B bytes']),
      'acct_B'
    );

    clearAllSessionMaterials();
    const listAAfterSwitch = await listBrowserMaterials('acct_A');
    expect(listAAfterSwitch.map((m) => m.id)).toEqual(['acct-a-doc']);

    // Logout cleanup wipes Account A without disturbing Account B
    await clearBrowserMaterialsForAccount('acct_A');
    expect(await listBrowserMaterials('acct_A')).toEqual([]);
    expect((await listBrowserMaterials('acct_B')).map((m) => m.id)).toEqual(['acct-b-doc']);
  });
});
