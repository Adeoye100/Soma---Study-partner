import { SupabaseClient } from '@supabase/supabase-js';
import {
  SomaStore,
  ExamRow,
  QuestionRow,
  ExamResultRow,
  ExamSessionRow,
  UserProfileRow,
  Page,
  MarketplaceQueryOptions,
} from '@/seams/soma-store';
import { DatabaseError } from '@/shared/errors';
import { cacheService } from '@/infrastructure/cache';
import { logger } from '@/shared/utils/logger';
import { isSupabaseOutageError } from '@/adapters/store/redis-failover.adapter';

export interface FailoverMirrorStore extends SomaStore {
  mirrorPublicCatalog?: (rows: ExamRow[]) => Promise<void>;
  mirrorExam?: (row: ExamRow) => Promise<void>;
  mirrorQuestions?: (examId: string, rows: QuestionRow[]) => Promise<void>;
  mirrorUserHistory?: (
    userId: string,
    rows: Array<ExamResultRow & { exam?: Partial<ExamRow> }>
  ) => Promise<void>;
  hasPendingWrites?: () => boolean;
}

function isForeignKeyViolation(err: unknown): boolean {
  const anyErr = err as Record<string, any>;
  const code = String(anyErr?.code || anyErr?.details?.error?.code || '');
  const message = String(anyErr?.message || anyErr?.details?.error?.message || '');
  return code === '23503' || /foreign key constraint/i.test(message);
}

/**
 * ClerkSupabaseStoreAdapter - durable Postgres adapter for Clerk-authenticated sessions.
 *
 * Uses Clerk-compatible tables (`clerk_exams`, `clerk_questions`, `clerk_exam_sessions`,
 * `clerk_exam_results`) with `TEXT user_id` columns so Clerk subjects (`user_...`) persist
 * across container restarts and horizontal scaling without UUID cast errors.
 *
 * When paired with `RedisFailoverStoreAdapter` (`outageOnlyFallback = true`), transient
 * Supabase maintenance/outage errors transparently fail over to Upstash Redis and queue
 * idempotent replay writes while healthy reads mirror snapshots to Redis.
 */
export class ClerkSupabaseStoreAdapter implements SomaStore {
  // Fallback cache for question metadata if migration 009 has not added clerk_questions.metadata yet
  private readonly questionMetadataCache = new Map<string, Record<string, any>>();

  constructor(
    private readonly db: SupabaseClient,
    private readonly fallback?: FailoverMirrorStore,
    private readonly outageOnlyFallback = false
  ) {}

  private shouldUseFallback(err: unknown): boolean {
    if (!this.fallback) return false;
    if (!this.outageOnlyFallback) return true;
    if (isSupabaseOutageError(err)) return true;
    // During the brief recovery window before the outbox finishes draining, a child write
    // (session/result/question) referencing a failover-buffered exam can hit FK 23503.
    if (this.fallback.hasPendingWrites?.() && isForeignKeyViolation(err)) {
      return true;
    }
    return false;
  }

  private async runWithFallback<T>(
    opName: string,
    primaryFn: () => Promise<T>,
    fallbackFn?: () => Promise<T>
  ): Promise<T> {
    try {
      return await primaryFn();
    } catch (err: any) {
      if (fallbackFn && this.shouldUseFallback(err)) {
        logger.warn(`[ClerkSupabaseStoreAdapter] ${opName} routed to failover store`, {
          outageOnlyFallback: this.outageOnlyFallback,
          error: err?.message,
        });
        return await fallbackFn();
      }
      throw err;
    }
  }

  async createExam(
    data: Omit<ExamRow, 'id' | 'created_at' | 'updated_at'>
  ): Promise<ExamRow> {
    return this.runWithFallback(
      'createExam',
      async () => {
        const now = new Date().toISOString();
        const basePayload = {
          user_id: data.user_id,
          title: data.title,
          description: data.description ?? null,
          type: data.type,
          difficulty: data.difficulty,
          num_questions: data.num_questions,
          time_limit: data.time_limit ?? null,
          status: data.status ?? 'draft',
          config: (data as any).config ?? {},
          metadata: (data as any).metadata ?? {},
          created_at: now,
          updated_at: now,
        };
        const marketplacePayload = {
          ...basePayload,
          is_public: data.is_public === true,
          course_code: data.course_code ?? null,
          course_title: data.course_title ?? data.title,
          creator_display_name: data.creator_display_name ?? null,
          creator_avatar_seed: data.creator_avatar_seed ?? null,
          topics: Array.isArray(data.topics) ? data.topics : [],
          attempt_count: typeof data.attempt_count === 'number' ? data.attempt_count : 1,
        };

        let { data: row, error } = await this.db
          .from('clerk_exams')
          .insert([marketplacePayload])
          .select('*')
          .single();

        if (error && /(is_public|course_code|course_title|creator_display_name|topics|attempt_count)/i.test(error.message || '')) {
          logger.warn('[ClerkSupabaseStoreAdapter] Marketplace columns missing on clerk_exams; retrying insert without them until migration 013 is applied');
          const retry = await this.db
            .from('clerk_exams')
            .insert([basePayload])
            .select('*')
            .single();
          row = retry.data;
          error = retry.error;
        }

        if (error) throw new DatabaseError(`Failed to create Clerk exam: ${error.message}`, { error });
        await cacheService.invalidateUserCache(data.user_id);
        const created = row as ExamRow;
        void this.fallback?.mirrorExam?.(created).catch(() => {});
        return created;
      },
      this.fallback ? () => this.fallback!.createExam(data) : undefined
    );
  }

  async getExam(id: string, userId: string): Promise<ExamRow | null> {
    if (!userId) return null;
    return this.runWithFallback(
      'getExam',
      async () => {
        const { data, error } = await this.db
          .from('clerk_exams')
          .select('*')
          .eq('id', id)
          .eq('user_id', userId)
          .single();
        if (error && error.code !== 'PGRST116') {
          throw new DatabaseError(`Failed to get Clerk exam: ${error.message}`, { error });
        }
        const row = (data as ExamRow) ?? null;
        if (row) {
          void this.fallback?.mirrorExam?.(row).catch(() => {});
          return row;
        }
        if (this.fallback?.hasPendingWrites?.()) {
          return await this.fallback.getExam(id, userId);
        }
        return null;
      },
      this.fallback ? () => this.fallback!.getExam(id, userId) : undefined
    );
  }

  async getPublicExam(id: string): Promise<ExamRow | null> {
    if (!id) return null;
    return this.runWithFallback(
      'getPublicExam',
      async () => {
        const { data, error } = await this.db
          .from('clerk_exams')
          .select('*')
          .eq('id', id)
          .eq('is_public', true)
          .single();
        if (error && error.code !== 'PGRST116') {
          if (/is_public/i.test(error.message || '')) return null;
          throw new DatabaseError(`Failed to get public exam: ${error.message}`, { error });
        }
        const row = (data as ExamRow) ?? null;
        if (row) {
          void this.fallback?.mirrorExam?.(row).catch(() => {});
          return row;
        }
        if (this.fallback?.hasPendingWrites?.() && this.fallback.getPublicExam) {
          return await this.fallback.getPublicExam(id);
        }
        return null;
      },
      this.fallback?.getPublicExam ? () => this.fallback!.getPublicExam!(id) : undefined
    );
  }

  async getPublicQuestions(examId: string): Promise<QuestionRow[]> {
    if (!examId) return [];
    return this.runWithFallback(
      'getPublicQuestions',
      async () => {
        const pub = await this.getPublicExam(examId);
        if (!pub) return [];

        const { data, error } = await this.db
          .from('clerk_questions')
          .select('*')
          .eq('exam_id', examId)
          .order('order_index', { ascending: true });

        if (error) throw new DatabaseError(`Failed to get public exam questions: ${error.message}`, { error });
        const mapped = ((data ?? []) as QuestionRow[]).map((row) => {
          if (!row.metadata && row.id && this.questionMetadataCache.has(row.id)) {
            return { ...row, metadata: this.questionMetadataCache.get(row.id) };
          }
          return row;
        });
        if (mapped.length > 0) {
          void this.fallback?.mirrorQuestions?.(examId, mapped).catch(() => {});
          return mapped;
        }
        if (this.fallback?.hasPendingWrites?.() && this.fallback.getPublicQuestions) {
          return await this.fallback.getPublicQuestions(examId);
        }
        return mapped;
      },
      this.fallback?.getPublicQuestions ? () => this.fallback!.getPublicQuestions!(examId) : undefined
    );
  }

  async listPublicExams(options: MarketplaceQueryOptions): Promise<Page<ExamRow>> {
    return this.runWithFallback(
      'listPublicExams',
      async () => {
        const offset = (options.page - 1) * options.limit;
        let query = this.db
          .from('clerk_exams')
          .select(
            'id, user_id, title, description, type, difficulty, num_questions, time_limit, status, is_public, course_code, course_title, creator_display_name, creator_avatar_seed, topics, attempt_count, created_at, updated_at',
            { count: 'exact' }
          )
          .eq('is_public', true)
          .eq('status', 'completed');

        if (options.type && options.type.toUpperCase() !== 'ALL') {
          query = query.eq('type', options.type.toUpperCase());
        }
        if (options.difficulty && options.difficulty.toLowerCase() !== 'all') {
          query = query.eq('difficulty', options.difficulty.toLowerCase());
        }
        const trimmedQ = (options.q || '').trim().replace(/[%_,()]/g, ' ');
        if (trimmedQ) {
          query = query.or(
            `course_code.ilike.%${trimmedQ}%,course_title.ilike.%${trimmedQ}%,title.ilike.%${trimmedQ}%,description.ilike.%${trimmedQ}%`
          );
        }

        if (options.sort === 'popular') {
          query = query.order('attempt_count', { ascending: false }).order('created_at', { ascending: false });
        } else {
          query = query.order('created_at', { ascending: false });
        }

        const { data, error, count } = await query.range(offset, offset + options.limit - 1);
        if (error) {
          if (/is_public|course_code/i.test(error.message || '')) {
            return { data: [], total: 0 };
          }
          throw new DatabaseError(`Failed to list public exams: ${error.message}`, { error });
        }

        const rows = (data ?? []) as ExamRow[];
        if (rows.length > 0) {
          void this.fallback?.mirrorPublicCatalog?.(rows).catch(() => {});
        }
        return { data: rows, total: count ?? 0 };
      },
      this.fallback?.listPublicExams ? () => this.fallback!.listPublicExams!(options) : undefined
    );
  }

  async incrementPublicExamAttempts(examId: string): Promise<number> {
    if (!examId) return 0;
    return this.runWithFallback(
      'incrementPublicExamAttempts',
      async () => {
        const { data, error } = await this.db.rpc('increment_marketplace_exam_attempts', {
          p_exam_id: examId,
        });
        if (error && isSupabaseOutageError(error)) {
          throw new DatabaseError(`Failed to increment public exam attempts: ${error.message}`, { error });
        }
        if (!error && typeof data === 'number') {
          return data;
        }
        return 0;
      },
      this.fallback?.incrementPublicExamAttempts
        ? () => this.fallback!.incrementPublicExamAttempts!(examId)
        : undefined
    );
  }

  async getUserExams(userId: string, page: number, limit: number): Promise<Page<ExamRow>> {
    return this.runWithFallback(
      'getUserExams',
      async () => {
        const offset = (page - 1) * limit;
        const { data, error, count } = await this.db
          .from('clerk_exams')
          .select('*', { count: 'exact' })
          .eq('user_id', userId)
          .order('created_at', { ascending: false })
          .range(offset, offset + limit - 1);

        if (error) throw new DatabaseError(`Failed to get Clerk user exams: ${error.message}`, { error });
        return { data: (data ?? []) as ExamRow[], total: count ?? 0 };
      },
      this.fallback ? () => this.fallback!.getUserExams(userId, page, limit) : undefined
    );
  }

  async updateExamStatus(
    id: string,
    userId: string,
    status: string,
    metadata?: Record<string, any>
  ): Promise<void> {
    if (!userId) throw new DatabaseError('Owner userId is required to update Clerk exam status');
    await this.runWithFallback(
      'updateExamStatus',
      async () => {
        const updates: Record<string, any> = { status, updated_at: new Date().toISOString() };
        if (metadata) updates.metadata = metadata;

        const { error } = await this.db
          .from('clerk_exams')
          .update(updates)
          .eq('id', id)
          .eq('user_id', userId);

        if (error) throw new DatabaseError(`Failed to update Clerk exam status: ${error.message}`, { error });
        await cacheService.invalidateExamCache(id);
      },
      this.fallback ? () => this.fallback!.updateExamStatus(id, userId, status, metadata) : undefined
    );
  }

  async updateExamMetadata(
    id: string,
    userId: string,
    patch: Partial<Pick<ExamRow, 'title' | 'description' | 'course_code' | 'course_title' | 'topics'>>
  ): Promise<void> {
    if (!userId) throw new DatabaseError('Owner userId is required to update Clerk exam metadata');
    await this.runWithFallback(
      'updateExamMetadata',
      async () => {
        const updates: Record<string, any> = { updated_at: new Date().toISOString() };
        if (typeof patch.title === 'string') updates.title = patch.title;
        if (typeof patch.description === 'string') updates.description = patch.description;
        if (patch.course_code !== undefined) updates.course_code = patch.course_code;
        if (patch.course_title !== undefined) updates.course_title = patch.course_title;
        if (Array.isArray(patch.topics)) updates.topics = patch.topics;

        let { error } = await this.db
          .from('clerk_exams')
          .update(updates)
          .eq('id', id)
          .eq('user_id', userId);

        if (error && /(course_code|course_title|topics)/i.test(error.message || '')) {
          const coreUpdates: Record<string, any> = { updated_at: updates.updated_at };
          if (typeof patch.title === 'string') coreUpdates.title = patch.title;
          if (typeof patch.description === 'string') coreUpdates.description = patch.description;
          const retry = await this.db
            .from('clerk_exams')
            .update(coreUpdates)
            .eq('id', id)
            .eq('user_id', userId);
          error = retry.error;
        }

        if (error) throw new DatabaseError(`Failed to update Clerk exam metadata: ${error.message}`, { error });
        await cacheService.invalidateExamCache(id);
      },
      this.fallback?.updateExamMetadata
        ? () => this.fallback!.updateExamMetadata!(id, userId, patch)
        : undefined
    );
  }

  async deleteExam(id: string, userId: string): Promise<void> {
    if (!userId) throw new DatabaseError('Owner userId is required to delete Clerk exam');
    await this.runWithFallback(
      'deleteExam',
      async () => {
        const ownedExam = await this.getExam(id, userId);
        if (!ownedExam) return;

        await this.db.from('clerk_questions').delete().eq('exam_id', id).eq('user_id', userId);
        await this.db.from('clerk_exam_results').delete().eq('exam_id', id).eq('user_id', userId);
        await this.db.from('clerk_exam_sessions').delete().eq('exam_id', id).eq('user_id', userId);

        const { error } = await this.db
          .from('clerk_exams')
          .delete()
          .eq('id', id)
          .eq('user_id', userId);
        if (error) throw new DatabaseError(`Failed to delete Clerk exam: ${error.message}`, { error });
        await cacheService.invalidateExamCache(id);
      },
      this.fallback ? () => this.fallback!.deleteExam(id, userId) : undefined
    );
  }

  async insertQuestions(
    rows: Omit<QuestionRow, 'id' | 'created_at'>[]
  ): Promise<QuestionRow[]> {
    return this.runWithFallback(
      'insertQuestions',
      async () => {
        const now = new Date().toISOString();
        const payloadWithMetadata = rows.map((q, index) => ({
          exam_id: q.exam_id,
          user_id: (q as any).user_id ?? null,
          question_text: q.question_text,
          question_type: q.question_type || 'OBJECTIVE',
          options: q.options ?? null,
          correct_answer: q.correct_answer,
          explanation: q.explanation ?? null,
          difficulty: q.difficulty || 'medium',
          topic: q.topic ?? null,
          subject: (q as any).subject ?? null,
          order_index: typeof q.order_index === 'number' ? q.order_index : index,
          points: typeof q.points === 'number' ? q.points : 10,
          metadata: q.metadata ?? {},
          created_at: now,
        }));

        let { data, error } = await this.db
          .from('clerk_questions')
          .insert(payloadWithMetadata)
          .select('*');

        if (error && /metadata/i.test(error.message || '')) {
          logger.warn('[ClerkSupabaseStoreAdapter] clerk_questions.metadata column missing; retrying insert without metadata until migration 009 is applied');
          const payloadWithoutMetadata = payloadWithMetadata.map(({ metadata: _m, ...rest }) => rest);
          const retryRes = await this.db
            .from('clerk_questions')
            .insert(payloadWithoutMetadata)
            .select('*');
          data = retryRes.data;
          error = retryRes.error;
        }

        if (error) throw new DatabaseError(`Failed to insert Clerk questions: ${error.message}`, { error });
        const inserted = (data ?? []) as QuestionRow[];
        inserted.forEach((savedRow, idx) => {
          const meta = rows[idx]?.metadata;
          if (meta && savedRow.id) {
            this.questionMetadataCache.set(savedRow.id, meta);
            if (!savedRow.metadata) {
              savedRow.metadata = meta;
            }
          }
        });
        if (inserted.length > 0 && inserted[0]?.exam_id) {
          void this.fallback?.mirrorQuestions?.(inserted[0].exam_id, inserted).catch(() => {});
        }
        return inserted;
      },
      this.fallback ? () => this.fallback!.insertQuestions(rows) : undefined
    );
  }

  async getQuestions(examId: string, userId: string): Promise<QuestionRow[]> {
    if (!userId) return [];
    return this.runWithFallback(
      'getQuestions',
      async () => {
        const ownedExam = await this.getExam(examId, userId);
        if (!ownedExam) return [];

        const { data, error } = await this.db
          .from('clerk_questions')
          .select('*')
          .eq('exam_id', examId)
          .order('order_index', { ascending: true });

        if (error) throw new DatabaseError(`Failed to get Clerk questions: ${error.message}`, { error });
        const mapped = ((data ?? []) as QuestionRow[])
          .filter((row) => !row.user_id || row.user_id === userId)
          .map((row) => {
            if (!row.metadata && row.id && this.questionMetadataCache.has(row.id)) {
              return { ...row, metadata: this.questionMetadataCache.get(row.id) };
            }
            return row;
          });
        if (mapped.length > 0) {
          void this.fallback?.mirrorQuestions?.(examId, mapped).catch(() => {});
          return mapped;
        }
        if (this.fallback?.hasPendingWrites?.()) {
          return await this.fallback.getQuestions(examId, userId);
        }
        return mapped;
      },
      this.fallback ? () => this.fallback!.getQuestions(examId, userId) : undefined
    );
  }

  async createSession(data: Omit<ExamSessionRow, 'id'>): Promise<ExamSessionRow> {
    return this.runWithFallback(
      'createSession',
      async () => {
        const now = new Date().toISOString();
        const sessionPayload = {
          exam_id: data.exam_id,
          user_id: data.user_id,
          status: data.status ?? 'in_progress',
          started_at: data.started_at ?? now,
          completed_at: data.completed_at ?? data.submitted_at ?? null,
          time_taken: typeof data.time_taken === 'number' ? data.time_taken : null,
          current_question_index:
            typeof data.current_question_index === 'number' ? data.current_question_index : 0,
          answers: data.answers ?? {},
          created_at: now,
          updated_at: now,
        };
        const { data: row, error } = await this.db
          .from('clerk_exam_sessions')
          .insert([sessionPayload])
          .select('*')
          .single();

        if (error) throw new DatabaseError(`Failed to create Clerk session: ${error.message}`, { error });
        return row as ExamSessionRow;
      },
      this.fallback ? () => this.fallback!.createSession(data) : undefined
    );
  }

  async getActiveSession(examId: string, userId: string): Promise<ExamSessionRow | null> {
    return this.runWithFallback(
      'getActiveSession',
      async () => {
        const { data, error } = await this.db
          .from('clerk_exam_sessions')
          .select('*')
          .eq('exam_id', examId)
          .eq('user_id', userId)
          .eq('status', 'in_progress')
          .single();

        if (error && error.code !== 'PGRST116') {
          throw new DatabaseError(`Failed to get Clerk active session: ${error.message}`, { error });
        }
        const sessionRow = (data as ExamSessionRow) ?? null;
        if (sessionRow) return sessionRow;
        if (this.fallback?.hasPendingWrites?.()) {
          return await this.fallback.getActiveSession(examId, userId);
        }
        return null;
      },
      this.fallback ? () => this.fallback!.getActiveSession(examId, userId) : undefined
    );
  }

  async updateSession(id: string, userId: string, updates: Partial<ExamSessionRow>): Promise<void> {
    if (!userId) throw new DatabaseError('Owner userId is required to update Clerk session');
    await this.runWithFallback(
      'updateSession',
      async () => {
        const safeUpdates: Record<string, unknown> = {
          updated_at: new Date().toISOString(),
        };
        if (updates.status !== undefined) safeUpdates.status = updates.status;
        if (updates.completed_at !== undefined) {
          safeUpdates.completed_at = updates.completed_at;
        } else if (updates.submitted_at !== undefined) {
          safeUpdates.completed_at = updates.submitted_at;
        }
        if (updates.time_taken !== undefined) safeUpdates.time_taken = updates.time_taken;
        if (updates.current_question_index !== undefined) {
          safeUpdates.current_question_index = updates.current_question_index;
        }
        if (updates.answers !== undefined) safeUpdates.answers = updates.answers;

        const { error } = await this.db
          .from('clerk_exam_sessions')
          .update(safeUpdates)
          .eq('id', id)
          .eq('user_id', userId);

        if (error) throw new DatabaseError(`Failed to update Clerk session: ${error.message}`, { error });
      },
      this.fallback ? () => this.fallback!.updateSession(id, userId, updates) : undefined
    );
  }

  async saveResult(
    data: Omit<ExamResultRow, 'id' | 'created_at'>
  ): Promise<ExamResultRow> {
    return this.runWithFallback(
      'saveResult',
      async () => {
        const { data: row, error } = await this.db
          .from('clerk_exam_results')
          .insert([{
            exam_id: data.exam_id,
            user_id: data.user_id,
            score: data.score,
            total_questions: data.total_questions,
            correct_answers: data.correct_answers,
            percentage: data.percentage ?? 0,
            passed: Boolean(data.passed),
            time_taken: data.time_taken ?? 0,
            answers: data.answers ?? [],
            feedback: data.feedback ?? null,
            created_at: new Date().toISOString(),
          }])
          .select('*')
          .single();

        if (error) throw new DatabaseError(`Failed to save Clerk result: ${error.message}`, { error });
        const saved = row as ExamResultRow;
        void this.fallback?.mirrorUserHistory?.(data.user_id, [saved]).catch(() => {});
        return saved;
      },
      this.fallback ? () => this.fallback!.saveResult(data) : undefined
    );
  }

  async getExamHistory(
    userId: string,
    page: number,
    limit: number,
    subject?: string,
    sortBy = 'created_at'
  ): Promise<Page<ExamResultRow & { exam?: Partial<ExamRow> }>> {
    return this.runWithFallback(
      'getExamHistory',
      async () => {
        const offset = (page - 1) * limit;
        const allowedSort = new Set(['created_at', 'percentage', 'score']);
        const orderCol = allowedSort.has(sortBy) ? sortBy : 'created_at';

        let query = this.db
          .from('clerk_exam_results')
          .select('*, clerk_exams!inner(title, type, difficulty)', { count: 'exact' })
          .eq('user_id', userId)
          .order(orderCol, { ascending: false })
          .range(offset, offset + limit - 1);

        if (subject) {
          query = query.ilike('clerk_exams.title', `%${subject}%`);
        }

        const { data, error, count } = await query;
        if (error) throw new DatabaseError(`Failed to get Clerk exam history: ${error.message}`, { error });

        const mapped = (data ?? []).map((row: any) => ({
          ...row,
          exam: row.clerk_exams ?? undefined,
        })) as Array<ExamResultRow & { exam?: Partial<ExamRow> }>;

        if (mapped.length > 0) {
          void this.fallback?.mirrorUserHistory?.(userId, mapped).catch(() => {});
        }

        if (this.fallback?.hasPendingWrites?.() && page === 1) {
          const pendingPage = await this.fallback.getExamHistory(userId, 1, limit, subject, sortBy);
          if (pendingPage.data.length > 0) {
            const seen = new Set(mapped.map((r) => r.id));
            const unsynced = pendingPage.data.filter((r) => r.id && !seen.has(r.id));
            if (unsynced.length > 0) {
              return {
                data: [...unsynced, ...mapped].slice(0, limit),
                total: (count ?? 0) + unsynced.length,
              };
            }
          }
        }

        return {
          data: mapped,
          total: count ?? 0,
        };
      },
      this.fallback ? () => this.fallback!.getExamHistory(userId, page, limit, subject, sortBy) : undefined
    );
  }

  async upsertUserProfile(_userId: string, _updates: Partial<UserProfileRow>): Promise<void> {
    // Clerk user profiles are managed in Clerk + Clerk exam stats; no-op for UUID-keyed user_profiles table.
    return;
  }
}

export default ClerkSupabaseStoreAdapter;
