import { UploadedFileRecord } from '../components/dashboard/types';
import { getAuthToken } from '../services/authToken';

export const LOCAL_INDEX_KEY = 'soma_uploaded_files';
export const INLINE_TEXT_MAX_CHARS = 64_000;
const IDB_NAME = 'soma_study_materials_db';
const IDB_VERSION = 1;
const IDB_STORE = 'materials';
const MAX_LOCAL_INDEX_ENTRIES = 50;

export interface StoredBrowserMaterial extends UploadedFileRecord {
  rawBlob?: Blob;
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

// In-memory session fallback for environments without IndexedDB (such as jsdom tests or strict private mode)
const sessionMaterialStore = new Map<string, StoredBrowserMaterial>();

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
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: 'id' });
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

async function idbGet(id: string): Promise<StoredBrowserMaterial | null> {
  const db = await openMaterialsDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(id);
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

async function idbGetAll(): Promise<StoredBrowserMaterial[]> {
  const db = await openMaterialsDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).getAll();
      req.onsuccess = () => {
        db.close();
        resolve(Array.isArray(req.result) ? (req.result as StoredBrowserMaterial[]) : []);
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

async function idbDelete(id: string): Promise<void> {
  const db = await openMaterialsDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(id);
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

function readLocalIndex(): UploadedFileRecord[] {
  try {
    const raw = localStorage.getItem(LOCAL_INDEX_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as UploadedFileRecord[]) : [];
  } catch {
    return [];
  }
}

function toIndexEntry(record: UploadedFileRecord): UploadedFileRecord {
  const copy: UploadedFileRecord = { ...record };
  // Never store raw binary blobs in localStorage; omit oversized text so localStorage stays well under 5 MB.
  if (typeof copy.fullContent === 'string' && copy.fullContent.length > INLINE_TEXT_MAX_CHARS) {
    delete copy.fullContent;
  }
  return copy;
}

function writeLocalIndex(records: UploadedFileRecord[]): void {
  const trimmed = records.slice(0, MAX_LOCAL_INDEX_ENTRIES).map(toIndexEntry);
  try {
    localStorage.setItem(LOCAL_INDEX_KEY, JSON.stringify(trimmed));
  } catch {
    // If localStorage is still tight, strip inline fullContent from index entries and retry
    try {
      const minimal = trimmed.map(({ fullContent: _drop, ...rest }) => rest);
      localStorage.setItem(LOCAL_INDEX_KEY, JSON.stringify(minimal));
    } catch {
      // Ignore storage quota errors cleanly
    }
  }
}

function stripBlob(item: StoredBrowserMaterial): UploadedFileRecord {
  const { rawBlob: _blob, ...record } = item;
  return record;
}

/**
 * Persist an uploaded study material (including its original file Blob and full extracted text)
 * inside browser storage (IndexedDB + lightweight localStorage metadata index).
 */
export async function saveBrowserMaterial(
  record: UploadedFileRecord,
  rawFile?: Blob
): Promise<UploadedFileRecord> {
  const storedRecord: StoredBrowserMaterial = {
    ...record,
    hasBrowserBlob: Boolean(rawFile || record.hasBrowserBlob),
    storedInBrowser: true,
    ...(rawFile ? { rawBlob: rawFile } : {}),
  };

  sessionMaterialStore.set(record.id, storedRecord);
  await idbPut(storedRecord);

  const existing = readLocalIndex();
  const filtered = existing.filter(
    (entry) =>
      entry.id !== record.id &&
      !(record.replicaId && entry.replicaId && entry.replicaId === record.replicaId)
  );

  const publicRecord = stripBlob(storedRecord);
  writeLocalIndex([publicRecord, ...filtered]);
  return publicRecord;
}

/**
 * List uploaded study materials available in browser storage (merging localStorage index,
 * IndexedDB records, and session cache).
 */
export async function listBrowserMaterials(): Promise<UploadedFileRecord[]> {
  const byId = new Map<string, UploadedFileRecord>();

  for (const item of readLocalIndex()) {
    if (item?.id) byId.set(item.id, item);
  }

  const idbItems = await idbGetAll();
  for (const item of idbItems) {
    if (item?.id) {
      const existing = byId.get(item.id);
      byId.set(item.id, {
        ...existing,
        ...stripBlob(item),
        storedInBrowser: true,
      });
    }
  }

  for (const [id, item] of sessionMaterialStore.entries()) {
    const existing = byId.get(id);
    byId.set(id, {
      ...existing,
      ...stripBlob(item),
      storedInBrowser: true,
    });
  }

  return [...byId.values()].sort(
    (a, b) => new Date(b.uploadedAt || 0).getTime() - new Date(a.uploadedAt || 0).getTime()
  );
}

/**
 * Ensure `fullContent` is populated on a material record, checking inline text,
 * browser IndexedDB/session storage, and finally the compressed database replica.
 */
export async function hydrateMaterialContent(
  record: UploadedFileRecord,
  authToken?: string | null
): Promise<UploadedFileRecord> {
  if (typeof record.fullContent === 'string' && record.fullContent.trim().length > 0) {
    return record;
  }

  const inSession = sessionMaterialStore.get(record.id);
  if (inSession?.fullContent && inSession.fullContent.trim().length > 0) {
    return { ...record, ...stripBlob(inSession) };
  }

  const inIdb = await idbGet(record.id);
  if (inIdb?.fullContent && inIdb.fullContent.trim().length > 0) {
    sessionMaterialStore.set(record.id, inIdb);
    return { ...record, ...stripBlob(inIdb) };
  }

  if (record.replicaId) {
    const token = authToken ?? (await getAuthToken().catch(() => null));
    if (token) {
      try {
        const res = await fetch(`/api/documents/replicas/${encodeURIComponent(record.replicaId)}`, {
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
            await saveBrowserMaterial(hydrated);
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
 * Sync compressed replica metadata from the backend database into the local browser list
 * so study materials remain visible even after clearing browser storage or switching devices.
 */
export async function syncRemoteReplicasToBrowser(
  authToken?: string | null
): Promise<UploadedFileRecord[]> {
  const localMaterials = await listBrowserMaterials();
  const token = authToken ?? (await getAuthToken().catch(() => null));
  if (!token) {
    return localMaterials;
  }

  try {
    const res = await fetch('/api/documents/replicas', {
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
      writeLocalIndex(merged);
    }
    return merged;
  } catch {
    return localMaterials;
  }
}

/**
 * Remove a study material from browser storage (localStorage + IndexedDB + session cache)
 * and delete its compressed replica in the backend database when linked.
 */
export async function deleteBrowserMaterial(
  id: string,
  replicaId?: string,
  authToken?: string | null
): Promise<void> {
  sessionMaterialStore.delete(id);
  await idbDelete(id);

  const remaining = readLocalIndex().filter((entry) => entry.id !== id);
  writeLocalIndex(remaining);

  if (replicaId) {
    const token = authToken ?? (await getAuthToken().catch(() => null));
    if (token) {
      try {
        await fetch(`/api/documents/replicas/${encodeURIComponent(replicaId)}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        });
      } catch {
        // Ignore remote deletion failures after local removal
      }
    }
  }
}

export function clearSessionMaterialStoreForTesting(): void {
  sessionMaterialStore.clear();
}
