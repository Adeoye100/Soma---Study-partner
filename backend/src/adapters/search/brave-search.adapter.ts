import { GroundedReference, SearchGroundingAdapter, sanitizeReferences } from '@/seams/search-grounding';
import { logger } from '@/shared/utils/logger';

/**
 * BraveSearchAdapter - Brave Web Search API adapter (2,000 free searches/month).
 * Activates automatically when BRAVE_SEARCH_API_KEY is configured.
 */
export class BraveSearchAdapter implements SearchGroundingAdapter {
  readonly name = 'brave';

  constructor(private readonly apiKey: string = (process.env.BRAVE_SEARCH_API_KEY || '').trim()) {}

  isAvailable(): boolean {
    return this.apiKey.length > 0;
  }

  async search(query: string, maxResults = 3): Promise<GroundedReference[]> {
    if (!this.isAvailable() || !query.trim()) return [];

    try {
      const url = new URL('https://api.search.brave.com/res/v1/web/search');
      url.searchParams.set('q', query.trim().slice(0, 240));
      url.searchParams.set('count', String(Math.min(Math.max(1, maxResults), 5)));
      url.searchParams.set('safesearch', 'moderate');

      const response = await fetch(url.toString(), {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'X-Subscription-Token': this.apiKey,
        },
        signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(4000) : undefined,
      });

      if (!response.ok) {
        logger.warn('[BraveSearchAdapter] Non-OK search status', { status: response.status });
        return [];
      }

      const data = (await response.json()) as {
        web?: { results?: Array<{ title?: string; url?: string; description?: string }> };
      };

      const mapped = (data.web?.results ?? []).map((item) => {
        let host = 'Web';
        try {
          if (item.url) host = new URL(item.url).hostname.replace(/^www\./, '');
        } catch {
          host = 'Web';
        }
        return {
          title: item.title || host,
          url: item.url || '',
          source: host,
          snippet: item.description,
        };
      });

      return sanitizeReferences(mapped, maxResults);
    } catch (err: any) {
      logger.warn('[BraveSearchAdapter] Search failed', { error: err?.message });
      return [];
    }
  }
}
