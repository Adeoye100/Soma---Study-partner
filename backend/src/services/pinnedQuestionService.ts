import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { config } from '@/config';
import { logger } from '@/shared/utils/logger';

export interface PinnedQuestionRecord {
  id: string;
  question: string;
  answer: string;
  topic: string;
  options?: string[];
  sourceTitle?: string;
  pinnedAt: string;
}

const MAX_PINS_PER_USER = 200;

export class PinnedQuestionService {
  private readonly useRemoteDb: boolean;
  private readonly allowLocalFallback: boolean;
  private readonly localPins = new Map<string, Map<string, PinnedQuestionRecord>>();
  private supabaseClient: SupabaseClient | null = null;

  constructor(options?: { useRemoteDb?: boolean; allowLocalFallback?: boolean }) {
    const isTest = process.env.NODE_ENV === 'test';
    const isDev = process.env.NODE_ENV === 'development';
    this.useRemoteDb = options?.useRemoteDb ?? !isTest;
    this.allowLocalFallback = options?.allowLocalFallback ?? (isTest || isDev);
  }

  private getSupabase(): SupabaseClient | null {
    if (!this.useRemoteDb) return null;
    if (this.supabaseClient) return this.supabaseClient;
    const key = config.supabaseServiceKey || config.supabaseAnonKey;
    if (!config.supabaseUrl || !key) return null;

    this.supabaseClient = createClient(config.supabaseUrl, key, {
      auth: { autoRefreshToken: false, persistSession: false },
      global: { headers: { 'X-Client-Info': 'soma-pinned-questions' } },
    });
    return this.supabaseClient;
  }

  private getUserMap(userId: string): Map<string, PinnedQuestionRecord> {
    let map = this.localPins.get(userId);
    if (!map) {
      map = new Map();
      this.localPins.set(userId, map);
    }
    return map;
  }

  async listPins(userId: string): Promise<PinnedQuestionRecord[]> {
    const supabase = this.getSupabase();
    if (supabase) {
      try {
        const { data, error } = await supabase
          .from('pinned_questions')
          .select('id, question, answer, topic, options, source_title, pinned_at')
          .eq('user_id', userId)
          .order('pinned_at', { ascending: false })
          .limit(MAX_PINS_PER_USER);

        if (!error && Array.isArray(data)) {
          return data.map((row: any) => ({
            id: String(row.id),
            question: String(row.question),
            answer: String(row.answer),
            topic: String(row.topic || 'General'),
            options: Array.isArray(row.options) ? row.options : undefined,
            sourceTitle: typeof row.source_title === 'string' ? row.source_title : undefined,
            pinnedAt: String(row.pinned_at || new Date().toISOString()),
          }));
        }

        if (error) {
          logger.warn('[PinnedQuestionService] DB listPins failed', {
            userId,
            error: error.message,
            code: error.code,
          });
        }
      } catch (err: any) {
        logger.warn('[PinnedQuestionService] DB listPins exception', {
          userId,
          error: err?.message,
        });
      }
    }

    if (!this.allowLocalFallback) {
      return [];
    }

    return [...this.getUserMap(userId).values()].sort(
      (a, b) => new Date(b.pinnedAt).getTime() - new Date(a.pinnedAt).getTime()
    );
  }

  async upsertPin(userId: string, pin: PinnedQuestionRecord): Promise<PinnedQuestionRecord> {
    const normalized: PinnedQuestionRecord = {
      id: pin.id.trim().slice(0, 160),
      question: pin.question.trim().slice(0, 2000),
      answer: pin.answer.trim().slice(0, 4000),
      topic: (pin.topic || 'General').trim().slice(0, 120),
      options: Array.isArray(pin.options) ? pin.options.slice(0, 10).map((o) => String(o).slice(0, 500)) : undefined,
      sourceTitle: pin.sourceTitle ? pin.sourceTitle.trim().slice(0, 200) : undefined,
      pinnedAt: pin.pinnedAt || new Date().toISOString(),
    };

    const supabase = this.getSupabase();
    if (supabase) {
      try {
        const { error } = await supabase
          .from('pinned_questions')
          .upsert(
            {
              id: normalized.id,
              user_id: userId,
              question: normalized.question,
              answer: normalized.answer,
              topic: normalized.topic,
              options: normalized.options ?? null,
              source_title: normalized.sourceTitle ?? null,
              pinned_at: normalized.pinnedAt,
              updated_at: new Date().toISOString(),
            },
            { onConflict: 'user_id,id' }
          );

        if (!error) {
          if (this.allowLocalFallback) {
            this.getUserMap(userId).set(normalized.id, normalized);
          }
          return normalized;
        }

        logger.warn('[PinnedQuestionService] DB upsertPin failed', {
          userId,
          pinId: normalized.id,
          error: error.message,
          code: error.code,
        });
      } catch (err: any) {
        logger.warn('[PinnedQuestionService] DB upsertPin exception', {
          userId,
          pinId: normalized.id,
          error: err?.message,
        });
      }
    }

    if (this.allowLocalFallback) {
      const map = this.getUserMap(userId);
      map.set(normalized.id, normalized);
      if (map.size > MAX_PINS_PER_USER) {
        const oldest = map.keys().next().value;
        if (oldest) map.delete(oldest);
      }
    }

    return normalized;
  }

  async deletePin(userId: string, id: string): Promise<boolean> {
    let deletedRemote = false;
    const supabase = this.getSupabase();
    if (supabase) {
      try {
        const { data, error } = await supabase
          .from('pinned_questions')
          .delete()
          .eq('user_id', userId)
          .eq('id', id)
          .select('id');

        if (!error && Array.isArray(data) && data.length > 0) {
          deletedRemote = true;
        } else if (error) {
          logger.warn('[PinnedQuestionService] DB deletePin failed', {
            userId,
            pinId: id,
            error: error.message,
            code: error.code,
          });
        }
      } catch (err: any) {
        logger.warn('[PinnedQuestionService] DB deletePin exception', {
          userId,
          pinId: id,
          error: err?.message,
        });
      }
    }

    let deletedLocal = false;
    if (this.allowLocalFallback) {
      deletedLocal = this.getUserMap(userId).delete(id);
    }

    return deletedRemote || deletedLocal;
  }

  resetForTesting(): void {
    this.localPins.clear();
  }
}

export const pinnedQuestionService = new PinnedQuestionService();
export default pinnedQuestionService;
