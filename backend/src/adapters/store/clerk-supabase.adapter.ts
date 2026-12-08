import { SupabaseClient } from '@supabase/supabase-js';
import {
  SomaStore,
  ExamRow,
  QuestionRow,
  ExamResultRow,
  ExamSessionRow,
  UserProfileRow,
  Page,
} from '@/seams/soma-store';
import { DatabaseError } from '@/shared/errors';
import { cacheService } from '@/infrastructure/cache';
import { logger } from '@/shared/utils/logger';

/**
 * ClerkSupabaseStoreAdapter - durable Postgres adapter for Clerk-authenticated sessions.
 *
 * Uses Clerk-compatible tables (`clerk_exams`, `clerk_questions`, `clerk_exam_sessions`,
 * `clerk_exam_results`) with `TEXT user_id` columns so Clerk subjects (`user_...`) persist
 * across container restarts and horizontal scaling without UUID cast errors.
 */
export class ClerkSupabaseStoreAdapter implements SomaStore {
  constructor(
    private readonly db: SupabaseClient,
    private readonly fallback?: SomaStore
  ) {}

  private async runWithFallback<T>(
    opName: string,
    primaryFn: () => Promise<T>,
    fallbackFn?: () => Promise<T>
  ): Promise<T> {
    try {
      return await primaryFn();
    } catch (err: any) {
      if (this.fallback && fallbackFn) {
        logger.warn(`[ClerkSupabaseStoreAdapter] ${opName} fell back to local dev store`, {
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
        const { data: row, error } = await this.db
          .from('clerk_exams')
          .insert([{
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
          }])
          .select('*')
          .single();

        if (error) throw new DatabaseError(`Failed to create Clerk exam: ${error.message}`, { error });
        await cacheService.invalidateUserCache(data.user_id);
        return row as ExamRow;
      },
      this.fallback ? () => this.fallback!.createExam(data) : undefined
    );
  }

  async getExam(id: string, userId?: string): Promise<ExamRow | null> {
    return this.runWithFallback(
      'getExam',
      async () => {
        let query = this.db.from('clerk_exams').select('*').eq('id', id);
        if (userId) {
          query = query.eq('user_id', userId);
        }
        const { data, error } = await query.single();
        if (error && error.code !== 'PGRST116') {
          throw new DatabaseError(`Failed to get Clerk exam: ${error.message}`, { error });
        }
        return (data as ExamRow) ?? null;
      },
      this.fallback ? () => this.fallback!.getExam(id, userId) : undefined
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
    status: string,
    metadata?: Record<string, any>
  ): Promise<void> {
    await this.runWithFallback(
      'updateExamStatus',
      async () => {
        const updates: Record<string, any> = { status, updated_at: new Date().toISOString() };
        if (metadata) updates.metadata = metadata;

        const { error } = await this.db
          .from('clerk_exams')
          .update(updates)
          .eq('id', id);

        if (error) throw new DatabaseError(`Failed to update Clerk exam status: ${error.message}`, { error });
        await cacheService.invalidateExamCache(id);
      },
      this.fallback ? () => this.fallback!.updateExamStatus(id, status, metadata) : undefined
    );
  }

  async deleteExam(id: string): Promise<void> {
    await this.runWithFallback(
      'deleteExam',
      async () => {
        await this.db.from('clerk_questions').delete().eq('exam_id', id);
        await this.db.from('clerk_exam_results').delete().eq('exam_id', id);
        await this.db.from('clerk_exam_sessions').delete().eq('exam_id', id);

        const { error } = await this.db.from('clerk_exams').delete().eq('id', id);
        if (error) throw new DatabaseError(`Failed to delete Clerk exam: ${error.message}`, { error });
        await cacheService.invalidateExamCache(id);
      },
      this.fallback ? () => this.fallback!.deleteExam(id) : undefined
    );
  }

  async insertQuestions(
    rows: Omit<QuestionRow, 'id' | 'created_at'>[]
  ): Promise<QuestionRow[]> {
    return this.runWithFallback(
      'insertQuestions',
      async () => {
        const now = new Date().toISOString();
        const payload = rows.map((q, index) => ({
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
          created_at: now,
        }));

        const { data, error } = await this.db
          .from('clerk_questions')
          .insert(payload)
          .select('*');

        if (error) throw new DatabaseError(`Failed to insert Clerk questions: ${error.message}`, { error });
        return (data ?? []) as QuestionRow[];
      },
      this.fallback ? () => this.fallback!.insertQuestions(rows) : undefined
    );
  }

  async getQuestions(examId: string): Promise<QuestionRow[]> {
    return this.runWithFallback(
      'getQuestions',
      async () => {
        const { data, error } = await this.db
          .from('clerk_questions')
          .select('*')
          .eq('exam_id', examId)
          .order('order_index', { ascending: true });

        if (error) throw new DatabaseError(`Failed to get Clerk questions: ${error.message}`, { error });
        return (data ?? []) as QuestionRow[];
      },
      this.fallback ? () => this.fallback!.getQuestions(examId) : undefined
    );
  }

  async createSession(data: Omit<ExamSessionRow, 'id'>): Promise<ExamSessionRow> {
    return this.runWithFallback(
      'createSession',
      async () => {
        const now = new Date().toISOString();
        const { data: row, error } = await this.db
          .from('clerk_exam_sessions')
          .insert([{ ...data, created_at: now, updated_at: now }])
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
        return (data as ExamSessionRow) ?? null;
      },
      this.fallback ? () => this.fallback!.getActiveSession(examId, userId) : undefined
    );
  }

  async updateSession(id: string, updates: Partial<ExamSessionRow>): Promise<void> {
    await this.runWithFallback(
      'updateSession',
      async () => {
        const { error } = await this.db
          .from('clerk_exam_sessions')
          .update({ ...updates, updated_at: new Date().toISOString() })
          .eq('id', id);

        if (error) throw new DatabaseError(`Failed to update Clerk session: ${error.message}`, { error });
      },
      this.fallback ? () => this.fallback!.updateSession(id, updates) : undefined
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
        return row as ExamResultRow;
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
        }));

        return {
          data: mapped as Array<ExamResultRow & { exam?: Partial<ExamRow> }>,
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
