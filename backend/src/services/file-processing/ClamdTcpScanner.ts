import crypto from 'crypto';
import net from 'net';
import tls from 'tls';
import { redisCache } from '@/infrastructure/cache';
import { logger } from '@/shared/utils/logger';

export interface ClamdScanConfig {
  host: string;
  port: number;
  tls?: boolean;
  timeoutMs?: number;
}

export interface ClamdScanVerdict {
  clean: boolean;
  threat?: string;
  rawResponse: string;
}

export interface HashReputationVerdict {
  checked: boolean;
  clean: boolean;
  cached?: boolean;
  threat?: string;
  source?: 'malwarebazaar';
}

const INSTREAM_CMD = Buffer.from('zINSTREAM\0', 'ascii');
const INSTREAM_END = Buffer.alloc(4, 0);
const CHUNK_SIZE = 64 * 1024;
const DEFAULT_CLAMD_TIMEOUT_MS = 25_000;
const DEFAULT_MALWAREBAZAAR_TIMEOUT_MS = 4_000;
const REDIS_CLEAN_TTL_SECONDS = 24 * 60 * 60; // 24 hours
const REDIS_INFECTED_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days
const AV_CACHE_KEY = (sha256: string) => `soma:av:sha256:${sha256}`;

const METADATA_HOSTS = new Set(['169.254.169.254', 'metadata.google.internal', 'metadata.goog']);

export function assertSafeClamdHost(rawHost: string): string {
  const host = rawHost.trim().toLowerCase();
  if (!host || METADATA_HOSTS.has(host) || host.startsWith('169.254.')) {
    throw new Error('CLAMD_HOST cannot target cloud metadata addresses');
  }
  return rawHost.trim();
}

/**
 * Stream a buffer to a remote or sidecar ClamAV `clamd` daemon via the native
 * `zINSTREAM\0` TCP protocol (zero npm dependencies, zero local signature RAM).
 */
export async function scanBufferWithClamd(
  buffer: Buffer,
  cfg: ClamdScanConfig
): Promise<ClamdScanVerdict> {
  const host = assertSafeClamdHost(cfg.host);
  const port = Number(cfg.port) || 3310;
  const timeoutMs = cfg.timeoutMs ?? DEFAULT_CLAMD_TIMEOUT_MS;

  return new Promise<ClamdScanVerdict>((resolve, reject) => {
    let settled = false;
    const chunks: Buffer[] = [];

    const finish = (err?: Error, verdict?: ClamdScanVerdict) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (err) reject(err);
      else if (verdict) resolve(verdict);
    };

    const socket: net.Socket = cfg.tls
      ? tls.connect({ host, port, servername: host })
      : net.createConnection({ host, port });

    socket.setTimeout(timeoutMs);

    socket.once('timeout', () => {
      finish(new Error(`ClamAV clamd scan timed out after ${timeoutMs}ms`));
    });

    socket.once('error', (err) => {
      finish(err instanceof Error ? err : new Error(String(err)));
    });

    socket.on('data', (chunk: Buffer) => {
      chunks.push(chunk);
    });

    socket.once('end', () => {
      const rawResponse = Buffer.concat(chunks).toString('utf8').replace(/\0+$/g, '').trim();
      if (!rawResponse) {
        finish(new Error('ClamAV clamd closed connection with an empty response'));
        return;
      }

      if (/^stream:\s*OK$/i.test(rawResponse)) {
        finish(undefined, { clean: true, rawResponse });
        return;
      }

      const foundMatch = rawResponse.match(/^stream:\s*(.+?)\s+FOUND$/i);
      if (foundMatch) {
        finish(undefined, {
          clean: false,
          threat: foundMatch[1].trim(),
          rawResponse,
        });
        return;
      }

      finish(new Error(`Unexpected ClamAV clamd response: ${rawResponse}`));
    });

    socket.once('close', () => {
      if (!settled) {
        finish(new Error('ClamAV clamd closed connection with an empty response'));
      }
    });

    const onConnected = () => {
      try {
        socket.write(INSTREAM_CMD);
        for (let offset = 0; offset < buffer.length; offset += CHUNK_SIZE) {
          const slice = buffer.subarray(offset, Math.min(offset + CHUNK_SIZE, buffer.length));
          const header = Buffer.allocUnsafe(4);
          header.writeUInt32BE(slice.length, 0);
          socket.write(header);
          socket.write(slice);
        }
        socket.write(INSTREAM_END);
      } catch (err: any) {
        finish(err instanceof Error ? err : new Error(String(err)));
      }
    };

    if (cfg.tls) {
      socket.once('secureConnect', onConnected);
    } else {
      socket.once('connect', onConnected);
    }
  });
}

/**
 * Privacy-safe SHA-256 hash reputation check against MalwareBazaar (abuse.ch, $0 free Auth-Key)
 * backed by Upstash Redis verdict caching. Only the SHA-256 hash is sent; file bytes stay private.
 */
export async function checkSha256Reputation(
  buffer: Buffer,
  options?: {
    authKey?: string;
    timeoutMs?: number;
    useCache?: boolean;
  }
): Promise<HashReputationVerdict> {
  const authKey = (options?.authKey ?? process.env.MALWAREBAZAAR_AUTH_KEY ?? '').trim();
  if (!authKey) {
    return { checked: false, clean: true };
  }

  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const useCache = options?.useCache ?? process.env.NODE_ENV !== 'test';

  if (useCache) {
    try {
      const cached = await redisCache.get<{ clean: boolean; threat?: string }>(AV_CACHE_KEY(sha256));
      if (cached && typeof cached.clean === 'boolean') {
        return {
          checked: true,
          clean: cached.clean,
          cached: true,
          threat: cached.threat,
          source: 'malwarebazaar',
        };
      }
    } catch {
      // Cache read failure never blocks upload scanning
    }
  }

  const timeoutMs = options?.timeoutMs ?? DEFAULT_MALWAREBAZAAR_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const body = new URLSearchParams({ query: 'get_info', hash: sha256 });
    const response = await fetch('https://mb-api.abuse.ch/api/v1/', {
      method: 'POST',
      headers: {
        'Auth-Key': authKey,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: body.toString(),
      signal: controller.signal,
    });

    if (!response.ok) {
      logger.warn('[Antivirus] MalwareBazaar lookup returned non-200 status', {
        status: response.status,
      });
      return { checked: false, clean: true };
    }

    const json = (await response.json()) as {
      query_status?: string;
      data?: Array<{ signature?: string | null; file_name?: string | null; tags?: string[] }>;
    };

    if (json.query_status === 'ok' && Array.isArray(json.data) && json.data.length > 0) {
      const sample = json.data[0];
      const signature = sample.signature?.trim() || sample.tags?.[0] || 'MalwareBazaar.KnownMalware';
      const threat = `MalwareBazaar:${signature}`;
      if (useCache) {
        await redisCache.set(AV_CACHE_KEY(sha256), { clean: false, threat }, REDIS_INFECTED_TTL_SECONDS).catch(() => {});
      }
      return {
        checked: true,
        clean: false,
        threat,
        source: 'malwarebazaar',
      };
    }

    if (json.query_status === 'hash_not_found') {
      if (useCache) {
        await redisCache.set(AV_CACHE_KEY(sha256), { clean: true }, REDIS_CLEAN_TTL_SECONDS).catch(() => {});
      }
      return {
        checked: true,
        clean: true,
        source: 'malwarebazaar',
      };
    }

    return { checked: false, clean: true };
  } catch (err: any) {
    logger.warn('[Antivirus] MalwareBazaar hash lookup skipped due to transient network error', {
      error: err?.message,
    });
    return { checked: false, clean: true };
  } finally {
    clearTimeout(timer);
  }
}
