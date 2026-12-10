import {
  GroundedReference,
  SearchGroundingAdapter,
  sanitizeReferences,
} from '@/seams/search-grounding';
import { TavilySearchAdapter } from '@/adapters/search/tavily-search.adapter';
import { BraveSearchAdapter } from '@/adapters/search/brave-search.adapter';
import { OpenWebAcademicSearchAdapter } from '@/adapters/search/open-web-academic.adapter';
import { logger } from '@/shared/utils/logger';

export interface MaterialFactCheckResult {
  references: GroundedReference[];
  promptContext: string;
  providerUsed: string | null;
}

export interface FactCheckQuestionLike {
  question_text: string;
  correct_answer: string;
  topic?: string;
  subject?: string;
  references?: GroundedReference[];
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'about', 'what', 'which',
  'when', 'where', 'does', 'have', 'been', 'were', 'they', 'their', 'there', 'would',
  'could', 'should', 'between', 'following', 'statement', 'correctly', 'describes',
  'according', 'material', 'notes', 'study', 'lecture', 'chapter', 'section', 'general',
  'true', 'false', 'none', 'above', 'below', 'most', 'best', 'used', 'using', 'called',
]);

function extractKeyTerms(text: string, maxTerms = 5): string {
  const tokens = text
    .replace(/[^\w\s-]/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 3 && !STOP_WORDS.has(t.toLowerCase()));

  const unique: string[] = [];
  const seen = new Set<string>();
  for (const token of tokens) {
    const key = token.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(token);
    if (unique.length >= maxTerms) break;
  }
  return unique.join(' ');
}

function extractMaterialQueries(materialText: string, subject?: string): string[] {
  const queries: string[] = [];
  const cleanSubject = (subject || '').trim();
  if (cleanSubject && cleanSubject.toLowerCase() !== 'general') {
    queries.push(cleanSubject);
  }

  // Extract heading-like short lines from the material first
  const lines = materialText
    .split(/\r?\n/)
    .map((l) => l.replace(/^[\s#*\-•\d.)]+/, '').trim())
    .filter((l) => l.length >= 6 && l.length <= 80 && !/[.?!]$/.test(l));

  for (const line of lines) {
    if (queries.length >= 3) break;
    const normalized = line.toLowerCase();
    if (!queries.some((q) => q.toLowerCase() === normalized)) {
      queries.push(line);
    }
  }

  if (queries.length < 2) {
    const keyTerms = extractKeyTerms(materialText.slice(0, 2500), 6);
    if (keyTerms) {
      const combined = cleanSubject && !keyTerms.toLowerCase().includes(cleanSubject.toLowerCase())
        ? `${cleanSubject} ${keyTerms}`
        : keyTerms;
      queries.push(combined);
    }
  }

  return queries.slice(0, 3);
}

/**
 * FactCheckModule - deep module owning material pre-check grounding and
 * per-question verified reference link attachment.
 *
 * Callers cross a 2-method interface (`buildFactCheckedContext`, `attachAnswerReferences`);
 * adapter selection (Tavily -> Brave -> Wikipedia/OpenAlex), query deduplication, caching,
 * URL sanitization, and graceful timeouts stay hidden inside.
 */
export class FactCheckModule {
  private readonly adapters: SearchGroundingAdapter[];
  private readonly queryCache = new Map<string, { refs: GroundedReference[]; provider: string | null; expiresAt: number }>();
  private readonly cacheTtlMs = 15 * 60 * 1000;

  constructor(adapters?: SearchGroundingAdapter[]) {
    this.adapters =
      adapters && adapters.length > 0
        ? adapters
        : [
            new TavilySearchAdapter(),
            new BraveSearchAdapter(),
            new OpenWebAcademicSearchAdapter(),
          ];
  }

  private async searchWithFailover(
    query: string,
    maxResults = 2
  ): Promise<{ refs: GroundedReference[]; provider: string | null }> {
    const normalizedKey = `${query.trim().toLowerCase()}::${maxResults}`;
    const cached = this.queryCache.get(normalizedKey);
    if (cached && cached.expiresAt > Date.now()) {
      return { refs: cached.refs, provider: cached.provider };
    }

    for (const adapter of this.adapters) {
      if (!adapter.isAvailable()) continue;
      try {
        const refs = sanitizeReferences(await adapter.search(query, maxResults), maxResults);
        if (refs.length > 0) {
          this.queryCache.set(normalizedKey, {
            refs,
            provider: adapter.name,
            expiresAt: Date.now() + this.cacheTtlMs,
          });
          return { refs, provider: adapter.name };
        }
      } catch (err: any) {
        logger.warn(`[FactCheckModule] Adapter "${adapter.name}" failed`, { error: err?.message });
      }
    }

    return { refs: [], provider: null };
  }

  /**
   * Pre-generation step: searches external trusted sources for key concepts in the
   * uploaded study material and returns concise verified snippets for the exam prompt.
   */
  async buildFactCheckedContext(
    materialText: string,
    subject?: string
  ): Promise<MaterialFactCheckResult> {
    if (process.env.DISABLE_FACT_CHECK === 'true') {
      return { references: [], promptContext: '', providerUsed: null };
    }

    const queries = extractMaterialQueries(materialText, subject);
    if (queries.length === 0) {
      return { references: [], promptContext: '', providerUsed: null };
    }

    const results = await Promise.allSettled(
      queries.map((q) => this.searchWithFailover(q, 2))
    );

    const collected: GroundedReference[] = [];
    let providerUsed: string | null = null;
    for (const res of results) {
      if (res.status === 'fulfilled') {
        if (!providerUsed && res.value.provider) {
          providerUsed = res.value.provider;
        }
        collected.push(...res.value.refs);
      }
    }

    const references = sanitizeReferences(collected, 5);
    if (references.length === 0) {
      return { references: [], promptContext: '', providerUsed };
    }

    const lines = references.map((ref, idx) => {
      const snippetPart = ref.snippet ? `: ${ref.snippet}` : '';
      return `[${idx + 1}] ${ref.title} (${ref.source})${snippetPart}`;
    });

    const promptContext = [
      '=== FACT-CHECKED EXTERNAL REFERENCE CONTEXT ===',
      'Use these verified reference facts to cross-check claims in the study material before writing questions and answer keys.',
      'If the uploaded study notes contain a clear factual error, typo, or outdated claim that conflicts with verified knowledge, prefer the factually accurate answer and briefly note the correction in the explanation field.',
      ...lines,
      '=== END FACT-CHECKED CONTEXT ===',
    ].join('\n');

    return { references, promptContext, providerUsed };
  }

  /**
   * Post-generation step: attaches 1 to 2 verified, clickable external reference links
   * to each generated question so learners can verify every answer after completing the exam.
   */
  async attachAnswerReferences<T extends FactCheckQuestionLike>(
    questions: T[],
    fallbackRefs: GroundedReference[] = [],
    subject?: string
  ): Promise<Array<T & { references: GroundedReference[] }>> {
    if (!Array.isArray(questions) || questions.length === 0) {
      return [];
    }

    if (process.env.DISABLE_FACT_CHECK === 'true') {
      return questions.map((q) => ({ ...q, references: sanitizeReferences(fallbackRefs, 2) }));
    }

    const safeFallbacks = sanitizeReferences(fallbackRefs, 2);

    // Deduplicate search queries across questions sharing the same topic + concept
    const queryPerQuestion = questions.map((q) => {
      const topic = (q.topic || '').trim();
      const subj = (q.subject || subject || '').trim();
      const answerTerms = extractKeyTerms(q.correct_answer || '', 3);
      const questionTerms = extractKeyTerms(q.question_text || '', 4);

      if (topic && topic.toLowerCase() !== 'general') {
        return answerTerms ? `${topic} ${answerTerms}` : topic;
      }
      if (subj && subj.toLowerCase() !== 'general') {
        return questionTerms ? `${subj} ${questionTerms}` : subj;
      }
      return questionTerms || answerTerms || 'study reference';
    });

    const uniqueQueries = Array.from(new Set(queryPerQuestion)).slice(0, 6);
    const queryMap = new Map<string, GroundedReference[]>();

    await Promise.allSettled(
      uniqueQueries.map(async (qStr) => {
        const { refs } = await this.searchWithFailover(qStr, 2);
        queryMap.set(qStr, refs);
      })
    );

    return questions.map((q, idx) => {
      const query = queryPerQuestion[idx];
      const matched = queryMap.get(query) ?? [];
      const refs = sanitizeReferences(matched.length > 0 ? matched : safeFallbacks, 2);
      return {
        ...q,
        references: refs,
      };
    });
  }
}

export const factCheckModule = new FactCheckModule();
