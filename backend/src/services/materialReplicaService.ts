import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { promisify } from 'util';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { config } from '@/config';
import { logger } from '@/shared/utils/logger';

const gzipAsync = promisify(zlib.gzip);
const gunzipAsync = promisify(zlib.gunzip);

const INLINE_GZIP_PREFIX = 'gz:v1:';
const MAX_LOCAL_REPLICAS = 200;
export const MAX_DECOMPRESSED_TEXT_BYTES = 5 * 1024 * 1024; // 5 MB expansion bound
export const MAX_COMPRESSED_PAYLOAD_BYTES = 5 * 1024 * 1024; // 5 MB compressed bound

export interface CompressedTextPayload {
  compressedBase64: string;
  uncompressedBytes: number;
  compressedBytes: number;
  sha256: string;
}

export interface MaterialReplicaSummary {
  id: string;
  userId: string;
  fileName: string;
  mimeType: string;
  originalFileSize: number;
  uncompressedBytes: number;
  compressedBytes: number;
  encoding: string;
  sha256: string;
  preview: string;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface MaterialReplicaWithContent extends MaterialReplicaSummary {
  extractedText: string;
}

interface StoredReplicaRow extends MaterialReplicaSummary {
  compressedContent: string;
}

export interface SaveReplicaInput {
  userId: string;
  fileName: string;
  mimeType: string;
  originalFileSize: number;
  extractedText: string;
  metadata?: Record<string, unknown>;
}

/**
 * Compress extracted text with level-9 gzip and compute its SHA-256 hash.
 */
export async function compressMaterialText(text: string): Promise<CompressedTextPayload> {
  const rawBuffer = Buffer.from(text, 'utf8');
  const inputBuffer =
    rawBuffer.length > MAX_DECOMPRESSED_TEXT_BYTES
      ? rawBuffer.subarray(0, MAX_DECOMPRESSED_TEXT_BYTES)
      : rawBuffer;
  const sha256 = crypto.createHash('sha256').update(inputBuffer).digest('hex');
  const compressed = await gzipAsync(inputBuffer, { level: zlib.constants.Z_BEST_COMPRESSION });

  if (compressed.length > MAX_COMPRESSED_PAYLOAD_BYTES) {
    throw new Error('Compressed material replica exceeds maximum allowed size');
  }

  return {
    compressedBase64: compressed.toString('base64'),
    uncompressedBytes: inputBuffer.length,
    compressedBytes: compressed.length,
    sha256,
  };
}

/**
 * Decompress a base64-encoded gzip payload back to UTF-8 text with a strict output size bound.
 */
export async function decompressMaterialText(
  encoded: string,
  maxOutputLength: number = MAX_DECOMPRESSED_TEXT_BYTES
): Promise<string> {
  if (!encoded) return '';
  const stripped = encoded.startsWith(INLINE_GZIP_PREFIX)
    ? encoded.slice(INLINE_GZIP_PREFIX.length)
    : encoded;
  const compressedBuffer = Buffer.from(stripped, 'base64');
  if (compressedBuffer.length > MAX_COMPRESSED_PAYLOAD_BYTES) {
    throw new Error('Compressed replica payload exceeds maximum allowed size');
  }
  const decompressed = await gunzipAsync(compressedBuffer, { maxOutputLength });
  return decompressed.toString('utf8');
}

/**
 * Encode text as a self-identifying inline gzip string (`gz:v1:<base64>`)
 * suitable for existing TEXT columns like public.materials.content.
 */
export async function encodeInlineCompressed(text: string): Promise<string> {
  if (!text) return '';
  if (text.startsWith(INLINE_GZIP_PREFIX)) return text;
  const { compressedBase64 } = await compressMaterialText(text);
  return `${INLINE_GZIP_PREFIX}${compressedBase64}`;
}

/**
 * Decode an inline compressed string (`gz:v1:<base64>`) or return plain text unchanged.
 */
export async function decodeInlineCompressed(payload: string): Promise<string> {
  if (!payload || !payload.startsWith(INLINE_GZIP_PREFIX)) {
    return payload;
  }
  return decompressMaterialText(payload);
}

function toSummary(row: StoredReplicaRow): MaterialReplicaSummary {
  const { compressedContent: _omitted, ...summary } = row;
  return summary;
}

function mapSupabaseRow(row: any): StoredReplicaRow {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    fileName: String(row.file_name),
    mimeType: String(row.mime_type),
    originalFileSize: Number(row.original_file_size) || 0,
    uncompressedBytes: Number(row.uncompressed_bytes) || 0,
    compressedBytes: Number(row.compressed_bytes) || 0,
    encoding: String(row.encoding || 'gzip-base64'),
    sha256: String(row.content_sha256 || ''),
    preview: String(row.preview || ''),
    compressedContent: String(row.compressed_content || ''),
    metadata: (row.metadata && typeof row.metadata === 'object' ? row.metadata : {}) as Record<string, unknown>,
    createdAt: String(row.created_at || new Date().toISOString()),
    updatedAt: String(row.updated_at || new Date().toISOString()),
  };
}

export class MaterialReplicaService {
  private readonly storePath: string;
  private readonly persistToDisk: boolean;
  private readonly useRemoteDb: boolean;
  private readonly allowLocalFallback: boolean;
  private readonly localReplicas = new Map<string, StoredReplicaRow>();
  private supabaseClient: SupabaseClient | null = null;

  constructor(options?: {
    storePath?: string;
    persistToDisk?: boolean;
    useRemoteDb?: boolean;
    allowLocalFallback?: boolean;
  }) {
    const nodeEnv = process.env.NODE_ENV;
    const isTest = nodeEnv === 'test';
    const isDev = nodeEnv === 'development';
    this.storePath = options?.storePath || path.resolve(process.cwd(), 'logs', 'material-replicas.json');
    // Only allow local disk fallback in explicit development; test uses in-memory only; production fails closed.
    this.allowLocalFallback = options?.allowLocalFallback ?? (isDev || isTest);
    this.persistToDisk = options?.persistToDisk ?? isDev;
    this.useRemoteDb = options?.useRemoteDb ?? !isTest;

    if (this.persistToDisk) {
      this.hydrateFromDisk();
    }
  }

  private getSupabase(): SupabaseClient | null {
    if (!this.useRemoteDb) return null;
    if (this.supabaseClient) return this.supabaseClient;
    const key = config.supabaseServiceKey || config.supabaseAnonKey;
    if (!config.supabaseUrl || !key) return null;

    this.supabaseClient = createClient(config.supabaseUrl, key, {
      auth: { autoRefreshToken: false, persistSession: false },
      global: { headers: { 'X-Client-Info': 'soma-material-replicas' } },
    });
    return this.supabaseClient;
  }

  private hydrateFromDisk(): void {
    try {
      if (!fs.existsSync(this.storePath)) return;
      const raw = fs.readFileSync(this.storePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed?.replicas)) {
        for (const row of parsed.replicas as StoredReplicaRow[]) {
          if (row?.id && row?.userId) {
            this.localReplicas.set(row.id, row);
          }
        }
      }
    } catch (err: any) {
      logger.warn('[MaterialReplicaService] Could not hydrate local replica store', {
        error: err?.message,
      });
    }
  }

  private flushToDisk(): void {
    if (!this.persistToDisk) return;
    try {
      fs.mkdirSync(path.dirname(this.storePath), { recursive: true });
      const rows = [...this.localReplicas.values()]
        .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
        .slice(0, MAX_LOCAL_REPLICAS);
      const tmpPath = `${this.storePath}.tmp.${process.pid}`;
      fs.writeFileSync(tmpPath, JSON.stringify({ replicas: rows }), { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmpPath, this.storePath);
    } catch (err: any) {
      logger.warn('[MaterialReplicaService] Could not flush local replica store', {
        error: err?.message,
      });
    }
  }

  private upsertLocal(row: StoredReplicaRow): StoredReplicaRow {
    // Deduplicate by (userId, sha256)
    for (const [existingId, existing] of this.localReplicas.entries()) {
      if (existing.userId === row.userId && existing.sha256 === row.sha256) {
        const merged: StoredReplicaRow = {
          ...existing,
          ...row,
          id: existingId,
          createdAt: existing.createdAt,
        };
        this.localReplicas.set(existingId, merged);
        this.flushToDisk();
        return merged;
      }
    }

    this.localReplicas.set(row.id, row);
    if (this.localReplicas.size > MAX_LOCAL_REPLICAS) {
      const oldestKey = this.localReplicas.keys().next().value;
      if (oldestKey) this.localReplicas.delete(oldestKey);
    }
    this.flushToDisk();
    return row;
  }

  async saveReplica(input: SaveReplicaInput): Promise<MaterialReplicaSummary | null> {
    const compressed = await compressMaterialText(input.extractedText);
    const now = new Date().toISOString();
    const preview = input.extractedText.slice(0, 220).trim() + (input.extractedText.length > 220 ? '...' : '');
    const baseRow: StoredReplicaRow = {
      id: crypto.randomUUID(),
      userId: input.userId,
      fileName: input.fileName,
      mimeType: input.mimeType,
      originalFileSize: input.originalFileSize,
      uncompressedBytes: compressed.uncompressedBytes,
      compressedBytes: compressed.compressedBytes,
      encoding: 'gzip-base64',
      sha256: compressed.sha256,
      preview,
      compressedContent: compressed.compressedBase64,
      metadata: input.metadata || {},
      createdAt: now,
      updatedAt: now,
    };

    const supabase = this.getSupabase();
    if (supabase) {
      try {
        const { data, error } = await supabase
          .from('material_replicas')
          .upsert(
            {
              user_id: baseRow.userId,
              file_name: baseRow.fileName,
              mime_type: baseRow.mimeType,
              original_file_size: baseRow.originalFileSize,
              uncompressed_bytes: baseRow.uncompressedBytes,
              compressed_bytes: baseRow.compressedBytes,
              encoding: baseRow.encoding,
              content_sha256: baseRow.sha256,
              preview: baseRow.preview,
              compressed_content: baseRow.compressedContent,
              metadata: baseRow.metadata,
              updated_at: now,
            },
            { onConflict: 'user_id,content_sha256' }
          )
          .select('*')
          .single();

        if (!error && data) {
          const mapped = mapSupabaseRow(data);
          if (this.allowLocalFallback) {
            this.upsertLocal(mapped);
          }
          logger.info('[MaterialReplicaService] Saved compressed replica to database', {
            replicaId: mapped.id,
            userId: mapped.userId,
            fileName: mapped.fileName,
            uncompressedBytes: mapped.uncompressedBytes,
            compressedBytes: mapped.compressedBytes,
          });
          return toSummary(mapped);
        }

        if (error) {
          logger.error('[MaterialReplicaService] Database replica upsert failed', {
            userId: input.userId,
            fileName: input.fileName,
            error: error.message,
            code: error.code,
            allowLocalFallback: this.allowLocalFallback,
          });
        }
      } catch (err: any) {
        logger.error('[MaterialReplicaService] Database replica upsert exception', {
          userId: input.userId,
          fileName: input.fileName,
          error: err?.message,
          allowLocalFallback: this.allowLocalFallback,
        });
      }
    }

    if (!this.allowLocalFallback) {
      // Fail closed in production: never write multi-tenant content to shared local disk
      return null;
    }

    const stored = this.upsertLocal(baseRow);
    return toSummary(stored);
  }

  async listReplicas(userId: string, limit = 50): Promise<MaterialReplicaSummary[]> {
    const supabase = this.getSupabase();
    if (supabase) {
      try {
        const { data, error } = await supabase
          .from('material_replicas')
          .select('id,user_id,file_name,mime_type,original_file_size,uncompressed_bytes,compressed_bytes,encoding,content_sha256,preview,metadata,created_at,updated_at')
          .eq('user_id', userId)
          .order('updated_at', { ascending: false })
          .limit(limit);

        if (!error && Array.isArray(data)) {
          return data.map((row: any) => toSummary(mapSupabaseRow(row)));
        }
        if (error) {
          logger.warn('[MaterialReplicaService] Database listReplicas fell back to local store', {
            userId,
            error: error.message,
            code: error.code,
          });
        }
      } catch (err: any) {
        logger.warn('[MaterialReplicaService] Database listReplicas exception, using local store', {
          userId,
          error: err?.message,
        });
      }
    }

    if (!this.allowLocalFallback) {
      return [];
    }

    return [...this.localReplicas.values()]
      .filter((row) => row.userId === userId)
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
      .slice(0, limit)
      .map(toSummary);
  }

  async getReplicaWithContent(id: string, userId: string): Promise<MaterialReplicaWithContent | null> {
    const supabase = this.getSupabase();
    if (supabase) {
      try {
        const { data, error } = await supabase
          .from('material_replicas')
          .select('*')
          .eq('id', id)
          .eq('user_id', userId)
          .single();

        if (!error && data) {
          const mapped = mapSupabaseRow(data);
          const extractedText = await decompressMaterialText(mapped.compressedContent);
          return { ...toSummary(mapped), extractedText };
        }
        if (error && error.code !== 'PGRST116') {
          logger.warn('[MaterialReplicaService] Database getReplica fell back to local store', {
            id,
            userId,
            error: error.message,
            code: error.code,
          });
        }
      } catch (err: any) {
        logger.warn('[MaterialReplicaService] Database getReplica exception, using local store', {
          id,
          userId,
          error: err?.message,
        });
      }
    }

    if (!this.allowLocalFallback) {
      return null;
    }

    const local = this.localReplicas.get(id);
    if (!local || local.userId !== userId) {
      return null;
    }

    const extractedText = await decompressMaterialText(local.compressedContent);
    return { ...toSummary(local), extractedText };
  }

  async deleteReplica(id: string, userId: string): Promise<boolean> {
    let deletedRemote = false;
    const supabase = this.getSupabase();
    if (supabase) {
      try {
        const { data, error } = await supabase
          .from('material_replicas')
          .delete()
          .eq('id', id)
          .eq('user_id', userId)
          .select('id');

        if (!error && Array.isArray(data) && data.length > 0) {
          deletedRemote = true;
        } else if (error) {
          logger.error('[MaterialReplicaService] Database deleteReplica failed', {
            id,
            userId,
            error: error.message,
            code: error.code,
          });
        }
      } catch (err: any) {
        logger.error('[MaterialReplicaService] Database deleteReplica exception', {
          id,
          userId,
          error: err?.message,
        });
      }
    }

    let deletedLocal = false;
    if (this.allowLocalFallback) {
      const existing = this.localReplicas.get(id);
      if (existing && existing.userId === userId) {
        this.localReplicas.delete(id);
        this.flushToDisk();
        deletedLocal = true;
      }
    }

    return deletedRemote || deletedLocal;
  }

  resetForTesting(): void {
    this.localReplicas.clear();
  }
}

export const materialReplicaService = new MaterialReplicaService();
export default materialReplicaService;
