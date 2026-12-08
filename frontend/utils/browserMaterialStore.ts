import { UploadedFileRecord } from '../components/dashboard/types';
import { getAuthToken } from '../services/authToken';
import { apiUrl } from './apiBase';

export const LOCAL_INDEX_KEY = 'soma_uploaded_files';
export const INLINE_TEXT_MAX_CHARS = 64_000;
export const MAX_LOCAL_INDEX_ENTRIES = 50;

const IDB_NAME = 'soma_study_materials_db';
const IDB_VERSION = 2;
const IDB_STORE = 'materials_v2';
const LEGACY_ACCOUNT_KEY = '__anonymous__';

export interface StoredBrowserMaterial extends UploadedFileRecord {
  storageKey?: string;
  accountId?: string;
  rawBlob?: Blob;
}

export interface DeleteMaterialResult {
  localDeleted: boolean;
  remoteDeleted: boolean;
}

interface RemoteReplicaSummary {
  id: string;
  fileName: string;
  mimeType: string;
  originalFileSize: number;
  uncompressedBytes: number;
  compressedBytes: number;
  sha256: string;
  preview: string;
  metadata?: {
    method?: string;
    confidence?: number;
    pages?: number;
    warnings?: string[];
    processingTimeMs?: number;
  };
  createdAt: string;
  updatedAt: string;
}

// Account-scoped in-memory session fallback for environments without IndexedDB
const sessionMaterialStore = new Map<string, StoredBrowserMaterial>();

function normalizeAccountId(accountId?: string | null): string {
  const trimmed = typeof accountId === 'string' ? accountId.trim() : '';
  return trimmed || LEGACY_ACCOUNT_KEY;
}

export function getLocalIndexKey(accountId?: string | null): string {
  const trimmed = typeof accountId === 'string' ? accountId.trim() : '';
  return trimmed ? `${LOCAL_INDEX_KEY}::${trimmed}` : LOCAL_INDEX_KEY;
}

function makeStorageKey(accountId: string, id: string): string {
  return `${accountId}::${id}`;
}

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function openMaterialsDb(): Promise<IDBDatabase | null> {
  if (!hasIndexedDb()) return Promise.resolve(null);

  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(IDB_NAME, IDB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        // Remove legacy unscoped v1 store so old shared data cannot leak across accounts
        if (db.objectStoreNames.contains('materials')) {
          db.deleteObjectStore('materials');
        }
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          const store = db.createObjectStore(IDB_STORE, { keyPath: 'storageKey' });
          store.createIndex('accountId', 'accountId', { unique: false });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbPut(item: StoredBrowserMaterial): Promise<boolean> {
  const db = await openMaterialsDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(item);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

async function idbGet(storageKey: string): Promise<StoredBrowserMaterial | null> {
  const db = await openMaterialsDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(storageKey);
      req.onsuccess = () => {
        db.close();
        resolve((req.result as StoredBrowserMaterial | undefined) ?? null);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

async function idbGetAllForAccount(accountId: string): Promise<StoredBrowserMaterial[]> {
  const db = await openMaterialsDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.indexNames.contains('accountId')
        ? store.index('accountId').getAll(IDBKeyRange.only(accountId))
        : store.getAll();
      req.onsuccess = () => {
        db.close();
        const rows = Array.isArray(req.result) ? (req.result as StoredBrowserMaterial[]) : [];
        resolve(rows.filter((r) => r?.accountId === accountId));
      };
      req.onerror = () => {
        db.close();
        resolve([]);
      };
    } catch {
      db.close();
      resolve([]);
    }
  });
}

async function idbDeleteKeys(storageKeys: string[]): Promise<void> {
  if (storageKeys.length === 0) return;
  const db = await openMaterialsDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      for (const key of storageKeys) {
        store.delete(key);
      }
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

function readLocalIndex(accountId?: string | null): UploadedFileRecord[] {
  try {
    const raw = localStorage.getItem(getLocalIndexKey(accountId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as UploadedFileRecord[]) : [];
  } catch {
    return [];
  }
}

function toIndexEntry(record: UploadedFileRecord): UploadedFileRecord {
  const copy: UploadedFileRecord = { ...record };
  if (typeof copy.fullContent === 'string' && copy.fullContent.length > INLINE_TEXT_MAX_CHARS) {
    delete copy.fullContent;
  }
  return copy;
}

function writeLocalIndex(
  accountId: string | null | undefined,
  records: UploadedFileRecord[]
): UploadedFileRecord[] {
  const kept = records.slice(0, MAX_LOCAL_INDEX_ENTRIES);
  const evicted = records.slice(MAX_LOCAL_INDEX_ENTRIES);
  const serialized = kept.map(toIndexEntry);

  try {
    localStorage.setItem(getLocalIndexKey(accountId), JSON.stringify(serialized));
  } catch {
    try {
      const minimal = serialized.map(({ fullContent: _drop, ...rest }) => rest);
      localStorage.setItem(getLocalIndexKey(accountId), JSON.stringify(minimal));
    } catch {
      // Ignore storage quota errors cleanly
    }
  }

  return evicted;
}

function stripInternal(item: StoredBrowserMaterial): UploadedFileRecord {
  const { rawBlob: _blob, storageKey: _key, accountId: _acct, ...record } = item;
  return record;
}

/**
 * Persist an uploaded study material (including its original file Blob and full extracted text)
 * inside account-scoped browser storage (IndexedDB + lightweight localStorage metadata index),
 * and evict any records trimmed past the retention limit from IndexedDB as well.
 */
export async function saveBrowserMaterial(
  record: UploadedFileRecord,
  rawFile?: Blob,
  accountId?: string | null
): Promise<UploadedFileRecord> {
  const scope = normalizeAccountId(accountId);
  const storageKey = makeStorageKey(scope, record.id);

  const storedRecord: StoredBrowserMaterial = {
    ...record,
    storageKey,
    accountId: scope,
    hasBrowserBlob: Boolean(rawFile || record.hasBrowserBlob),
    storedInBrowser: true,
    ...(rawFile ? { rawBlob: rawFile } : {}),
  };

  sessionMaterialStore.set(storageKey, storedRecord);
  await idbPut(storedRecord);

  const existing = readLocalIndex(accountId);
  const filtered = existing.filter(
    (entry) =>
      entry.id !== record.id &&
      !(record.replicaId && entry.replicaId && entry.replicaId === record.replicaId)
  );

  const publicRecord = stripInternal(storedRecord);
  const evicted = writeLocalIndex(accountId, [publicRecord, ...filtered]);

  // Bounded IndexedDB retention: evict trimmed records and their Blobs
  if (evicted.length > 0) {
    const evictedKeys = evicted.map((e) => makeStorageKey(scope, e.id));
    for (const key of evictedKeys) {
      sessionMaterialStore.delete(key);
    }
    await idbDeleteKeys(evictedKeys);
  }

  return publicRecord;
}

/**
 * List uploaded study materials strictly scoped to `accountId`.
 */
export async function listBrowserMaterials(accountId?: string | null): Promise<UploadedFileRecord[]> {
  const scope = normalizeAccountId(accountId);
  const byId = new Map<string, UploadedFileRecord>();

  for (const item of readLocalIndex(accountId)) {
    if (item?.id) byId.set(item.id, item);
  }

  const idbItems = await idbGetAllForAccount(scope);
  for (const item of idbItems) {
    if (item?.id && item.accountId === scope) {
      const existing = byId.get(item.id);
      byId.set(item.id, {
        ...existing,
        ...stripInternal(item),
        storedInBrowser: true,
      });
    }
  }

  for (const item of sessionMaterialStore.values()) {
    if (item?.id && item.accountId === scope) {
      const existing = byId.get(item.id);
      byId.set(item.id, {
        ...existing,
        ...stripInternal(item),
        storedInBrowser: true,
      });
    }
  }

  return [...byId.values()].sort(
    (a, b) => new Date(b.uploadedAt || 0).getTime() - new Date(a.uploadedAt || 0).getTime()
  );
}

/**
 * Ensure `fullContent` is populated on a material record owned by `accountId`,
 * checking inline text, account-scoped browser IndexedDB/session storage, and finally
 * the authenticated user's compressed database replica.
 */
export async function hydrateMaterialContent(
  record: UploadedFileRecord,
  authToken?: string | null,
  accountId?: string | null
): Promise<UploadedFileRecord> {
  if (typeof record.fullContent === 'string' && record.fullContent.trim().length > 0) {
    return record;
  }

  const scope = normalizeAccountId(accountId);
  const storageKey = makeStorageKey(scope, record.id);

  const inSession = sessionMaterialStore.get(storageKey);
  if (inSession && inSession.accountId === scope && inSession.fullContent?.trim()) {
    return { ...record, ...stripInternal(inSession) };
  }

  const inIdb = await idbGet(storageKey);
  if (inIdb && inIdb.accountId === scope && inIdb.fullContent?.trim()) {
    sessionMaterialStore.set(storageKey, inIdb);
    return { ...record, ...stripInternal(inIdb) };
  }

  if (record.replicaId) {
    const token = authToken ?? (await getAuthToken().catch(() => null));
    if (token) {
      try {
        const res = await fetch(apiUrl(`/api/documents/replicas/${encodeURIComponent(record.replicaId)}`), {
          method: 'GET',
          headers: { Authorization: `Bearer ${token}` },
        });
        if (res.ok) {
          const data = await res.json();
          const extractedText = data?.replica?.extractedText;
          if (typeof extractedText === 'string' && extractedText.trim().length > 0) {
            const hydrated: UploadedFileRecord = {
              ...record,
              fullContent: extractedText,
              storedInBrowser: true,
            };
            await saveBrowserMaterial(hydrated, undefined, accountId);
            return hydrated;
          }
        }
      } catch {
        // Fall through gracefully with current record
      }
    }
  }

  return record;
}

/**
 * Sync compressed replica metadata from the backend database into the current account's
 * browser material list.
 */
export async function syncRemoteReplicasToBrowser(
  authToken?: string | null,
  accountId?: string | null
): Promise<UploadedFileRecord[]> {
  const localMaterials = await listBrowserMaterials(accountId);
  const token = authToken ?? (await getAuthToken().catch(() => null));
  if (!token) {
    return localMaterials;
  }

  try {
    const res = await fetch(apiUrl('/api/documents/replicas'), {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      return localMaterials;
    }

    const payload = await res.json();
    const replicas: RemoteReplicaSummary[] = Array.isArray(payload?.replicas) ? payload.replicas : [];
    if (replicas.length === 0) {
      return localMaterials;
    }

    const merged = [...localMaterials];
    const existingReplicaIds = new Set(
      merged.map((m) => m.replicaId).filter((id): id is string => Boolean(id))
    );
    const existingShas = new Set(
      merged.map((m) => m.contentSha256).filter((sha): sha is string => Boolean(sha))
    );

    let addedAny = false;
    for (const replica of replicas) {
      if (existingReplicaIds.has(replica.id) || (replica.sha256 && existingShas.has(replica.sha256))) {
        continue;
      }
      merged.push({
        id: `replica_${replica.id}`,
        name: replica.fileName,
        size: replica.originalFileSize,
        type: replica.mimeType,
        mimeType: replica.mimeType,
        uploadedAt: replica.updatedAt || replica.createdAt,
        contentSnippet: replica.preview || '',
        replicaId: replica.id,
        compressedBytes: replica.compressedBytes,
        contentSha256: replica.sha256,
        method: replica.metadata?.method,
        confidence: replica.metadata?.confidence,
        pages: replica.metadata?.pages,
        warnings: replica.metadata?.warnings,
        processingTimeMs: replica.metadata?.processingTimeMs,
        storedInBrowser: false,
      });
      addedAny = true;
    }

    merged.sort(
      (a, b) => new Date(b.uploadedAt || 0).getTime() - new Date(a.uploadedAt || 0).getTime()
    );

    if (addedAny) {
      const evicted = writeLocalIndex(accountId, merged);
      if (evicted.length > 0) {
        const scope = normalizeAccountId(accountId);
        const evictedKeys = evicted.map((e) => makeStorageKey(scope, e.id));
        for (const key of evictedKeys) sessionMaterialStore.delete(key);
        await idbDeleteKeys(evictedKeys);
      }
    }
    return merged.slice(0, MAX_LOCAL_INDEX_ENTRIES);
  } catch {
    return localMaterials;
  }
}

/**
 * Remove a study material from the current account's browser storage and delete its
 * compressed replica in the backend database when linked. Reports whether remote
 * deletion succeeded instead of silently ignoring failures.
 */
export async function deleteBrowserMaterial(
  id: string,
  replicaId?: string,
  authToken?: string | null,
  accountId?: string | null
): Promise<DeleteMaterialResult> {
  const scope = normalizeAccountId(accountId);
  const storageKey = makeStorageKey(scope, id);

  const hadSession = sessionMaterialStore.delete(storageKey);
  await idbDeleteKeys([storageKey]);

  const existing = readLocalIndex(accountId);
  const remaining = existing.filter((entry) => entry.id !== id);
  const localDeleted = hadSession || remaining.length !== existing.length;
  writeLocalIndex(accountId, remaining);

  if (!replicaId) {
    return { localDeleted, remoteDeleted: true };
  }

  const token = authToken ?? (await getAuthToken().catch(() => null));
  if (!token) {
    return { localDeleted, remoteDeleted: false };
  }

  try {
    const res = await fetch(apiUrl(`/api/documents/replicas/${encodeURIComponent(replicaId)}`), {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    return { localDeleted, remoteDeleted: res.ok };
  } catch {
    return { localDeleted, remoteDeleted: false };
  }
}

/**
 * Clear all browser-stored study materials (localStorage index, IndexedDB entries, and
 * in-memory session cache) for a specific account.
 */
export async function clearBrowserMaterialsForAccount(accountId: string): Promise<void> {
  const scope = normalizeAccountId(accountId);
  const keysToDelete: string[] = [];

  for (const [key, item] of sessionMaterialStore.entries()) {
    if (item.accountId === scope) {
      sessionMaterialStore.delete(key);
      keysToDelete.push(key);
    }
  }

  const idbItems = await idbGetAllForAccount(scope);
  for (const item of idbItems) {
    if (item.storageKey) keysToDelete.push(item.storageKey);
  }

  await idbDeleteKeys([...new Set(keysToDelete)]);
  try {
    localStorage.removeItem(getLocalIndexKey(accountId));
  } catch {
    // ignore
  }
}

/**
 * Clear all in-memory session materials (invoked on logout or account switch).
 */
export function clearAllSessionMaterials(): void {
  sessionMaterialStore.clear();
}

export function clearSessionMaterialStoreForTesting(): void {
  sessionMaterialStore.clear();
}
