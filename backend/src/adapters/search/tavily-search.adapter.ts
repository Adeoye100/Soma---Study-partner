import { GroundedReference, SearchGroundingAdapter, sanitizeReferences } from '@/seams/search-grounding';
import { logger } from '@/shared/utils/logger';

/**
 * TavilySearchAdapter - AI/RAG web search adapter (1,000 free searches/month).
 * Activates automatically when TAVILY_API_KEY is configured.
 */
export class TavilySearchAdapter implements SearchGroundingAdapter {
  readonly name = 'tavily';

  constructor(private readonly apiKey: string = (process.env.TAVILY_API_KEY || '').trim()) {}

  isAvailable(): boolean {
    return this.apiKey.length > 0;
  }

  async search(query: string, maxResults = 3): Promise<GroundedReference[]> {
    if (!this.isAvailable() || !query.trim()) return [];

    try {
      const response = await fetch('https://api.tavily.com/search', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          api_key: this.apiKey,
          query: query.trim().slice(0, 240),
          search_depth: 'basic',
          max_results: Math.min(Math.max(1, maxResults), 5),
          include_answer: false,
          include_raw_content: false,
        }),
        signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(4000) : undefined,
      });

      if (!response.ok) {
        logger.warn('[TavilySearchAdapter] Non-OK search status', { status: response.status });
        return [];
      }

      const data = (await response.json()) as {
        results?: Array<{ title?: string; url?: string; content?: string }>;
      };

      const mapped = (data.results ?? []).map((item) => {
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
          snippet: item.content,
        };
      });

      return sanitizeReferences(mapped, maxResults);
    } catch (err: any) {
      logger.warn('[TavilySearchAdapter] Search failed', { error: err?.message });
      return [];
    }
  }
}
