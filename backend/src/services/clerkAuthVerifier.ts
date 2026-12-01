import crypto from 'crypto';
import jwt, { JwtPayload } from 'jsonwebtoken';
import { AuthenticationError } from '@/shared/errors';
import { logger } from '@/shared/utils/logger';

export interface ClerkVerifiedUser {
  id: string;
  email: string;
  username?: string;
  full_name?: string;
  role: string;
}

interface JwkKey {
  kid?: string;
  kty: string;
  alg?: string;
  use?: string;
  n?: string;
  e?: string;
  [key: string]: unknown;
}

interface JwksResponse {
  keys: JwkKey[];
}

interface JwksCacheEntry {
  keys: JwkKey[];
  fetchedAt: number;
}

const JWKS_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
const jwksCache = new Map<string, JwksCacheEntry>();

/**
 * Decode a Clerk publishable key (pk_test_... / pk_live_...) into its Frontend API host.
 */
export function deriveClerkFrontendApiHost(publishableKey?: string): string | null {
  if (!publishableKey) return null;
  const match = publishableKey.trim().match(/^pk_(?:test|live)_(.+)$/);
  if (!match) return null;

  try {
    const decoded = Buffer.from(match[1], 'base64').toString('utf8').replace(/\$$/, '').trim();
    if (!decoded || !decoded.includes('.')) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

export function isClerkConfigured(): boolean {
  return Boolean(
    process.env.CLERK_JWT_KEY ||
    process.env.CLERK_JWKS_URL ||
    process.env.PUBLIC_CLERK_PUBLISHABLE_KEY ||
    process.env.CLERK_PUBLISHABLE_KEY ||
    process.env.CLERK_SECRET_KEY
  );
}

/**
 * Quickly inspect the unverified JWT header to see if this token is an RS256 Clerk-style token.
 */
export function isClerkTokenCandidate(token: string): boolean {
  if (!isClerkConfigured()) return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;

  try {
    const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    return header?.alg === 'RS256';
  } catch {
    return false;
  }
}

async function fetchJwksKeys(forceRefresh = false): Promise<JwkKey[]> {
  const publishableKey = process.env.PUBLIC_CLERK_PUBLISHABLE_KEY || process.env.CLERK_PUBLISHABLE_KEY;
  const frontendHost = deriveClerkFrontendApiHost(publishableKey);

  const explicitJwksUrl = process.env.CLERK_JWKS_URL;
  const secretKey = process.env.CLERK_SECRET_KEY;

  const jwksUrl = explicitJwksUrl
    || (frontendHost ? `https://${frontendHost}/.well-known/jwks.json` : 'https://api.clerk.com/v1/jwks');

  const cached = jwksCache.get(jwksUrl);
  if (!forceRefresh && cached && Date.now() - cached.fetchedAt < JWKS_CACHE_TTL_MS) {
    return cached.keys;
  }

  const headers: Record<string, string> = { Accept: 'application/json' };
  if (jwksUrl === 'https://api.clerk.com/v1/jwks' && secretKey) {
    headers.Authorization = `Bearer ${secretKey}`;
  }

  const response = await fetch(jwksUrl, { headers });
  if (!response.ok) {
    throw new AuthenticationError(`Failed to fetch Clerk JWKS (${response.status})`);
  }

  const body = (await response.json()) as JwksResponse;
  if (!Array.isArray(body.keys) || body.keys.length === 0) {
    throw new AuthenticationError('Clerk JWKS endpoint returned no signing keys');
  }

  jwksCache.set(jwksUrl, { keys: body.keys, fetchedAt: Date.now() });
  return body.keys;
}

function buildUserFromPayload(payload: JwtPayload): ClerkVerifiedUser {
  const sub = typeof payload.sub === 'string' ? payload.sub : '';
  if (!sub) {
    throw new AuthenticationError('Clerk token missing subject claim');
  }

  const email =
    (typeof payload.email === 'string' && payload.email) ||
    (typeof payload.primary_email === 'string' && payload.primary_email) ||
    `${sub}@clerk.local`;

  const role =
    (typeof payload.role === 'string' && payload.role) ||
    (typeof (payload.metadata as Record<string, unknown> | undefined)?.role === 'string'
      ? ((payload.metadata as Record<string, unknown>).role as string)
      : 'student');

  return {
    id: sub,
    email,
    username: typeof payload.username === 'string' ? payload.username : undefined,
    full_name: typeof payload.name === 'string' ? payload.name : undefined,
    role,
  };
}

/**
 * Cryptographically verify a Clerk RS256 session JWT using either CLERK_JWT_KEY (PEM)
 * or the Clerk JWKS endpoint derived from PUBLIC_CLERK_PUBLISHABLE_KEY / CLERK_SECRET_KEY.
 */
export async function verifyClerkToken(token: string): Promise<ClerkVerifiedUser> {
  const staticPem = process.env.CLERK_JWT_KEY?.replace(/\\n/g, '\n').trim();

  if (staticPem) {
    try {
      const payload = jwt.verify(token, staticPem, {
        algorithms: ['RS256'],
        clockTolerance: 10,
      }) as JwtPayload;
      return buildUserFromPayload(payload);
    } catch (err: any) {
      logger.warn('[ClerkAuthVerifier] Static PEM verification failed:', { error: err?.message });
      throw new AuthenticationError(err?.message || 'Invalid Clerk token');
    }
  }

  const decodedComplete = jwt.decode(token, { complete: true });
  const kid = decodedComplete && typeof decodedComplete === 'object' ? decodedComplete.header?.kid : undefined;

  let keys = await fetchJwksKeys(false);
  let matchingJwk = kid ? keys.find((k) => k.kid === kid) : keys[0];

  if (!matchingJwk && kid) {
    // Key rotation: force-refresh JWKS once and retry lookup
    keys = await fetchJwksKeys(true);
    matchingJwk = keys.find((k) => k.kid === kid);
  }

  if (!matchingJwk) {
    throw new AuthenticationError('Unable to find matching Clerk signing key');
  }

  try {
    const publicKey = crypto.createPublicKey({ key: matchingJwk as crypto.JsonWebKey, format: 'jwk' });
    const payload = jwt.verify(token, publicKey, {
      algorithms: ['RS256'],
      clockTolerance: 10,
    }) as JwtPayload;
    return buildUserFromPayload(payload);
  } catch (err: any) {
    logger.warn('[ClerkAuthVerifier] JWKS verification failed:', { error: err?.message, kid });
    throw new AuthenticationError(err?.message || 'Invalid or expired Clerk token');
  }
}

export function clearClerkJwksCache(): void {
  jwksCache.clear();
}
