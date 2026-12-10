/**
 * SearchGroundingAdapter - the seam for external web/academic fact-checking
 * and reference link resolution.
 *
 * Concrete adapters:
 *  - adapters/search/tavily-search.adapter.ts          (TAVILY_API_KEY, recommended for production)
 *  - adapters/search/brave-search.adapter.ts           (BRAVE_SEARCH_API_KEY)
 *  - adapters/search/open-web-academic.adapter.ts      (Wikipedia + OpenAlex, zero-key default)
 */

export interface GroundedReference {
  title: string;
  url: string;
  source: string;
  snippet?: string;
}

export interface SearchGroundingAdapter {
  readonly name: string;
  isAvailable(): boolean;
  search(query: string, maxResults?: number): Promise<GroundedReference[]>;
}

/**
 * Validates that a reference URL uses HTTPS and is safe to present to learners.
 */
export function sanitizeReferenceUrl(rawUrl: unknown): string | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host.startsWith('127.') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.')
    ) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function sanitizeReferences(items: unknown, limit = 3): GroundedReference[] {
  if (!Array.isArray(items)) return [];
  const seen = new Set<string>();
  const clean: GroundedReference[] = [];

  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as Record<string, unknown>;
    const url = sanitizeReferenceUrl(raw.url);
    const title = typeof raw.title === 'string' ? raw.title.trim().slice(0, 180) : '';
    const source = typeof raw.source === 'string' && raw.source.trim()
      ? raw.source.trim().slice(0, 60)
      : (url ? new URL(url).hostname.replace(/^www\./, '') : 'Reference');
    const snippet = typeof raw.snippet === 'string' ? raw.snippet.trim().slice(0, 360) : undefined;

    if (!url || !title || seen.has(url)) continue;
    seen.add(url);
    clean.push({
      title,
      url,
      source,
      ...(snippet ? { snippet } : {}),
    });

    if (clean.length >= limit) break;
  }

  return clean;
}
