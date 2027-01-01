import crypto from 'crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  ExamResultRow,
  ExamRow,
  ExamSessionRow,
  MarketplaceQueryOptions,
  Page,
  QuestionRow,
  SomaStore,
  UserProfileRow,
} from '@/seams/soma-store';
import { redisCache } from '@/infrastructure/cache';
import { logger } from '@/shared/utils/logger';

export interface FailoverKvClient {
  get<T>(key: string): Promise<T | null>;
  set(key: string, value: unknown, ttlSeconds?: number): Promise<void>;
}

export type OutboxOperationType =
  | 'upsert_exam'
  | 'update_exam_metadata'
  | 'update_exam_status'
  | 'upsert_questions'
  | 'upsert_session'
  | 'update_session'
  | 'upsert_result'
  | 'increment_attempts'
  | 'delete_exam';

export interface OutboxOperation {
  idempotencyKey: string;
  op: OutboxOperationType;
  priority: number;
  createdAt: string;
  payload: Record<string, any>;
}

export interface OutboxDrainSummary {
  drained: number;
  remaining: number;
  supabaseReachable: boolean;
}

const FAILOVER_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days — easily covers maintenance windows + retries
const OUTBOX_KEY = 'soma:failover:outbox';
const PUBLIC_CATALOG_KEY = 'soma:failover:public_catalog';
const EXAM_KEY = (id: string) => `soma:failover:exam:${id}`;
const QUESTIONS_KEY = (examId: string) => `soma:failover:questions:${examId}`;
const USER_EXAMS_KEY = (userId: string) => `soma:failover:user_exams:${userId}`;
const SESSION_KEY = (examId: string, userId: string) => `soma:failover:session:${examId}:${userId}`;
const SESSION_BY_ID_KEY = (id: string) => `soma:failover:session_id:${id}`;
const USER_RESULTS_KEY = (userId: string) => `soma:failover:user_results:${userId}`;

const OP_PRIORITY: Record<OutboxOperationType, number> = {
  upsert_exam: 1,
  update_exam_metadata: 2,
  update_exam_status: 3,
  upsert_questions: 4,
  upsert_session: 5,
  update_session: 6,
  upsert_result: 7,
  increment_attempts: 8,
  delete_exam: 9,
};

const OUTAGE_ERROR_PATTERN =
  /(fetch failed|econnrefused|econnreset|etimedout|enotfound|ehostunreach|network|socket hang up|service unavailable|bad gateway|gateway timeout|maintenance|shutting down|terminating connection|cannot connect|connection terminated|the database system is starting up|502|503|504|57p01|57p02|57p03|08001|08006|pgrst00[0-3])/i;

/**
 * Returns true only for transient Postgres/Supabase availability or maintenance errors,
 * never for logical 4xx errors, validation failures, or ownership denials.
 */
export function isSupabaseOutageError(err: unknown): boolean {
  if (!err) return false;
  const anyErr = err as Record<string, any>;
  const status = Number(anyErr?.status || anyErr?.statusCode || anyErr?.details?.error?.status || 0);
  if (status === 502 || status === 503 || status === 504) return true;
  const text = [
    anyErr?.message,
    anyErr?.code,
    anyErr?.details?.error?.message,
    anyErr?.details?.error?.code,
    anyErr?.details?.error?.details,
    anyErr?.cause?.message,
    anyErr?.cause?.code,
  ]
    .filter(Boolean)
    .join(' ');
  return OUTAGE_ERROR_PATTERN.test(text);
}

const defaultKvClient: FailoverKvClient = {
  get: <T>(key: string) => redisCache.get<T>(key),
  set: (key: string, value: unknown, ttlSeconds?: number) =>
    redisCache.set(key, value, ttlSeconds),
};

/**
 * RedisFailoverStoreAdapter — durable, idempotent write-behind failover store
 * backed by Upstash Redis.
 *
 * - Serves mirrored public Marketplace exams, questions, and user history during
 *   Supabase maintenance windows.
 * - Buffers new exams, questions, sessions, and results in Redis with real UUIDs
 *   and queues idempotent upsert jobs (`onConflict: 'id'`) onto `soma:failover:outbox`.
 * - Drains the outbox automatically in FK dependency order once Supabase returns.
 */
export class RedisFailoverStoreAdapter implements SomaStore {
  private readonly kv: FailoverKvClient;
  private isDraining = false;
  private drainTimer: NodeJS.Timeout | null = null;
  private lastDrainAt: string | null = null;
  private totalDrained = 0;
  private pendingHint = false;

  constructor(kv: FailoverKvClient = defaultKvClient) {
    this.kv = kv;
  }

  hasPendingWrites(): boolean {
    return this.pendingHint;
  }

  // ── Read-through mirroring (called when Supabase is healthy) ──────────────

  async mirrorPublicCatalog(rows: ExamRow[]): Promise<void> {
    if (!Array.isArray(rows) || rows.length === 0) return;
    try {
      const existing = (await this.kv.get<ExamRow[]>(PUBLIC_CATALOG_KEY)) ?? [];
      const merged = new Map<string, ExamRow>();
      for (const row of existing) {
        if (row?.id) merged.set(row.id, row);
      }
      for (const row of rows) {
        if (row?.id) {
          merged.set(row.id, row);
          await this.kv.set(EXAM_KEY(row.id), row, FAILOVER_TTL_SECONDS);
        }
      }
      const catalog = [...merged.values()]
        .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''))
        .slice(0, 200);
      await this.kv.set(PUBLIC_CATALOG_KEY, catalog, FAILOVER_TTL_SECONDS);
    } catch {
      // Best-effort snapshot mirroring; never block healthy primary traffic
    }
  }

  async mirrorExam(row: ExamRow): Promise<void> {
    if (!row?.id) return;
    try {
      await this.kv.set(EXAM_KEY(row.id), row, FAILOVER_TTL_SECONDS);
      if (row.user_id) {
        const ids = (await this.kv.get<string[]>(USER_EXAMS_KEY(row.user_id))) ?? [];
        if (!ids.includes(row.id)) {
          await this.kv.set(USER_EXAMS_KEY(row.user_id), [row.id, ...ids].slice(0, 100), FAILOVER_TTL_SECONDS);
        }
      }
      if (row.is_public) {
        await this.mirrorPublicCatalog([row]);
      }
    } catch {
      // Best-effort mirroring
    }
  }

  async mirrorQuestions(examId: string, rows: QuestionRow[]): Promise<void> {
    if (!examId || !Array.isArray(rows) || rows.length === 0) return;
    try {
      await this.kv.set(QUESTIONS_KEY(examId), rows, FAILOVER_TTL_SECONDS);
    } catch {
      // Best-effort mirroring
    }
  }

  async mirrorUserHistory(
    userId: string,
    rows: Array<ExamResultRow & { exam?: Partial<ExamRow> }>
  ): Promise<void> {
    if (!userId || !Array.isArray(rows) || rows.length === 0) return;
    try {
      const existing = (await this.kv.get<ExamResultRow[]>(USER_RESULTS_KEY(userId))) ?? [];
      const merged = new Map<string, ExamResultRow>();
      for (const r of existing) {
        if (r?.id) merged.set(r.id, r);
      }
      for (const r of rows) {
        if (r?.id) merged.set(r.id, r);
      }
      const combined = [...merged.values()]
        .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''))
        .slice(0, 100);
      await this.kv.set(USER_RESULTS_KEY(userId), combined, FAILOVER_TTL_SECONDS);
    } catch {
      // Best-effort mirroring
    }
  }

  // ── Outbox management ─────────────────────────────────────────────────────

  private async enqueueOutbox(op: OutboxOperationType, idempotencyKey: string, payload: Record<string, any>): Promise<void> {
    const current = (await this.kv.get<OutboxOperation[]>(OUTBOX_KEY)) ?? [];
    const entry: OutboxOperation = {
      idempotencyKey,
      op,
      priority: OP_PRIORITY[op],
      createdAt: new Date().toISOString(),
      payload,
    };

    const existingIdx = current.findIndex((item) => item.idempotencyKey === idempotencyKey);
    if (existingIdx >= 0) {
      current[existingIdx] = entry;
    } else {
      current.push(entry);
    }
    this.pendingHint = true;
    await this.kv.set(OUTBOX_KEY, current, FAILOVER_TTL_SECONDS);
  }

  async getOutboxStats(): Promise<{ pendingCount: number; lastDrainAt: string | null; totalDrained: number }> {
    const current = (await this.kv.get<OutboxOperation[]>(OUTBOX_KEY)) ?? [];
    this.pendingHint = current.length > 0;
    return {
      pendingCount: current.length,
      lastDrainAt: this.lastDrainAt,
      totalDrained: this.totalDrained,
    };
  }

  // ── SomaStore failover methods ────────────────────────────────────────────

  async createExam(
    data: Omit<ExamRow, 'id' | 'created_at' | 'updated_at'>
  ): Promise<ExamRow> {
    const ts = new Date().toISOString();
    const id = crypto.randomUUID();
    const row: ExamRow = {
      ...data,
      id,
      status: data.status ?? 'draft',
      created_at: ts,
      updated_at: ts,
    };

    await this.mirrorExam(row);
    await this.enqueueOutbox('upsert_exam', `upsert_exam:${id}`, {
      id: row.id,
      user_id: row.user_id,
      title: row.title,
      description: row.description ?? null,
      type: row.type,
      difficulty: row.difficulty,
      num_questions: row.num_questions,
      time_limit: row.time_limit ?? null,
      status: row.status ?? 'draft',
      config: (data as any).config ?? {},
      metadata: row.metadata ?? {},
      is_public: row.is_public === true,
      course_code: row.course_code ?? null,
      course_title: row.course_title ?? row.title,
      creator_display_name: row.creator_display_name ?? null,
      creator_avatar_seed: row.creator_avatar_seed ?? null,
      topics: Array.isArray(row.topics) ? row.topics : [],
      attempt_count: typeof row.attempt_count === 'number' ? row.attempt_count : 1,
      created_at: row.created_at,
      updated_at: row.updated_at,
    });

    return row;
  }

  async getExam(id: string, userId: string): Promise<ExamRow | null> {
    if (!id || !userId) return null;
    const row = await this.kv.get<ExamRow>(EXAM_KEY(id));
    if (!row || row.user_id !== userId) return null;
    return row;
  }

  async getPublicExam(id: string): Promise<ExamRow | null> {
    if (!id) return null;
    const row = await this.kv.get<ExamRow>(EXAM_KEY(id));
    if (row && row.is_public === true) return row;
    const catalog = (await this.kv.get<ExamRow[]>(PUBLIC_CATALOG_KEY)) ?? [];
    return catalog.find((item) => item.id === id && item.is_public === true) ?? null;
  }

  async getPublicQuestions(examId: string): Promise<QuestionRow[]> {
    if (!examId) return [];
    const pub = await this.getPublicExam(examId);
    if (!pub) return [];
    return (await this.kv.get<QuestionRow[]>(QUESTIONS_KEY(examId))) ?? [];
  }

  async listPublicExams(options: MarketplaceQueryOptions): Promise<Page<ExamRow>> {
    const catalog = (await this.kv.get<ExamRow[]>(PUBLIC_CATALOG_KEY)) ?? [];
    const qLower = (options.q || '').trim().toLowerCase();
    const typeFilter = (options.type || '').trim().toUpperCase();
    const diffFilter = (options.difficulty || '').trim().toLowerCase();

    const matches = catalog.filter((e) => {
      if (e.is_public !== true || e.status !== 'completed') return false;
      if (typeFilter && typeFilter !== 'ALL' && e.type !== typeFilter) return false;
      if (diffFilter && diffFilter !== 'all' && e.difficulty !== diffFilter) return false;
      if (qLower) {
        const haystack = [
          e.course_code || '',
          e.course_title || '',
          e.title || '',
          e.description || '',
          ...(Array.isArray(e.topics) ? e.topics : []),
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(qLower)) return false;
      }
      return true;
    });

    if (options.sort === 'popular') {
      matches.sort(
        (a, b) =>
          (b.attempt_count ?? 1) - (a.attempt_count ?? 1) ||
          (b.created_at || '').localeCompare(a.created_at || '')
      );
    } else {
      matches.sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
    }

    const offset = (options.page - 1) * options.limit;
    return {
      data: matches.slice(offset, offset + options.limit),
      total: matches.length,
    };
  }

  async incrementPublicExamAttempts(examId: string): Promise<number> {
    if (!examId) return 0;
    const exam = await this.getPublicExam(examId);
    const next = (exam?.attempt_count ?? 1) + 1;
    if (exam) {
      await this.mirrorExam({ ...exam, attempt_count: next, updated_at: new Date().toISOString() });
    }
    await this.enqueueOutbox('increment_attempts', `increment_attempts:${examId}:${crypto.randomUUID()}`, {
      examId,
    });
    return next;
  }

  async getUserExams(userId: string, page: number, limit: number): Promise<Page<ExamRow>> {
    const ids = (await this.kv.get<string[]>(USER_EXAMS_KEY(userId))) ?? [];
    const rows: ExamRow[] = [];
    for (const id of ids) {
      const row = await this.kv.get<ExamRow>(EXAM_KEY(id));
      if (row && row.user_id === userId) rows.push(row);
    }
    const offset = (page - 1) * limit;
    return {
      data: rows.slice(offset, offset + limit),
      total: rows.length,
    };
  }

  async updateExamStatus(
    id: string,
    userId: string,
    status: string,
    metadata?: Record<string, any>
  ): Promise<void> {
    const ts = new Date().toISOString();
    const existing = await this.getExam(id, userId);
    if (existing) {
      await this.mirrorExam({
        ...existing,
        status,
        ...(metadata ? { metadata } : {}),
        updated_at: ts,
      });
    }
    await this.enqueueOutbox('update_exam_status', `update_exam_status:${id}`, {
      id,
      user_id: userId,
      status,
      ...(metadata ? { metadata } : {}),
      updated_at: ts,
    });
  }

  async updateExamMetadata(
    id: string,
    userId: string,
    patch: Partial<Pick<ExamRow, 'title' | 'description' | 'course_code' | 'course_title' | 'topics'>>
  ): Promise<void> {
    const ts = new Date().toISOString();
    const existing = await this.getExam(id, userId);
    if (existing) {
      await this.mirrorExam({
        ...existing,
        ...patch,
        updated_at: ts,
      });
    }
    await this.enqueueOutbox('update_exam_metadata', `update_exam_metadata:${id}`, {
      id,
      user_id: userId,
      ...patch,
      updated_at: ts,
    });
  }

  async deleteExam(id: string, userId: string): Promise<void> {
    const existing = await this.getExam(id, userId);
    if (existing) {
      await this.kv.set(EXAM_KEY(id), null, 60);
      const ids = (await this.kv.get<string[]>(USER_EXAMS_KEY(userId))) ?? [];
      await this.kv.set(
        USER_EXAMS_KEY(userId),
        ids.filter((x) => x !== id),
        FAILOVER_TTL_SECONDS
      );
      const catalog = (await this.kv.get<ExamRow[]>(PUBLIC_CATALOG_KEY)) ?? [];
      await this.kv.set(
        PUBLIC_CATALOG_KEY,
        catalog.filter((x) => x.id !== id),
        FAILOVER_TTL_SECONDS
      );
    }
    await this.enqueueOutbox('delete_exam', `delete_exam:${id}`, {
      id,
      user_id: userId,
    });
  }

  async insertQuestions(
    rows: Omit<QuestionRow, 'id' | 'created_at'>[]
  ): Promise<QuestionRow[]> {
    const ts = new Date().toISOString();
    const saved: QuestionRow[] = rows.map((q, idx) => ({
      ...q,
      id: crypto.randomUUID(),
      order_index: typeof q.order_index === 'number' ? q.order_index : idx,
      points: typeof q.points === 'number' ? q.points : 10,
      created_at: ts,
    }));

    const examId = saved[0]?.exam_id;
    if (examId) {
      await this.kv.set(QUESTIONS_KEY(examId), saved, FAILOVER_TTL_SECONDS);
      await this.enqueueOutbox('upsert_questions', `upsert_questions:${examId}`, {
        exam_id: examId,
        rows: saved.map((q) => ({
          id: q.id,
          exam_id: q.exam_id,
          user_id: q.user_id ?? null,
          question_text: q.question_text,
          question_type: q.question_type || 'OBJECTIVE',
          options: q.options ?? null,
          correct_answer: q.correct_answer,
          explanation: q.explanation ?? null,
          difficulty: q.difficulty || 'medium',
          topic: q.topic ?? null,
          subject: q.subject ?? null,
          order_index: q.order_index ?? 0,
          points: q.points ?? 10,
          metadata: q.metadata ?? {},
          created_at: q.created_at,
        })),
      });
    }

    return saved;
  }

  async getQuestions(examId: string, userId: string): Promise<QuestionRow[]> {
    if (!examId || !userId) return [];
    const exam = await this.getExam(examId, userId);
    if (!exam) return [];
    return (await this.kv.get<QuestionRow[]>(QUESTIONS_KEY(examId))) ?? [];
  }

  async createSession(data: Omit<ExamSessionRow, 'id'>): Promise<ExamSessionRow> {
    const ts = new Date().toISOString();
    const id = crypto.randomUUID();
    const row: ExamSessionRow = {
      ...data,
      id,
      status: data.status ?? 'in_progress',
      started_at: data.started_at ?? ts,
    };

    await this.kv.set(SESSION_KEY(row.exam_id, row.user_id), row, FAILOVER_TTL_SECONDS);
    await this.kv.set(
      SESSION_BY_ID_KEY(id),
      { examId: row.exam_id, userId: row.user_id },
      FAILOVER_TTL_SECONDS
    );

    await this.enqueueOutbox('upsert_session', `upsert_session:${id}`, {
      id: row.id,
      exam_id: row.exam_id,
      user_id: row.user_id,
      status: row.status,
      started_at: row.started_at,
      completed_at: row.completed_at ?? row.submitted_at ?? null,
      time_taken: typeof row.time_taken === 'number' ? row.time_taken : null,
      current_question_index:
        typeof row.current_question_index === 'number' ? row.current_question_index : 0,
      answers: row.answers ?? {},
      created_at: ts,
      updated_at: ts,
    });

    return row;
  }

  async getActiveSession(examId: string, userId: string): Promise<ExamSessionRow | null> {
    if (!examId || !userId) return null;
    const row = await this.kv.get<ExamSessionRow>(SESSION_KEY(examId, userId));
    if (!row || row.status !== 'in_progress') return null;
    return row;
  }

  async updateSession(
    id: string,
    userId: string,
    updates: Partial<ExamSessionRow>
  ): Promise<void> {
    const ts = new Date().toISOString();
    const ref = await this.kv.get<{ examId: string; userId: string }>(SESSION_BY_ID_KEY(id));
    if (ref && ref.userId === userId) {
      const existing = await this.kv.get<ExamSessionRow>(SESSION_KEY(ref.examId, userId));
      if (existing) {
        await this.kv.set(
          SESSION_KEY(ref.examId, userId),
          { ...existing, ...updates },
          FAILOVER_TTL_SECONDS
        );
      }
    }

    await this.enqueueOutbox('update_session', `update_session:${id}`, {
      id,
      user_id: userId,
      status: updates.status,
      completed_at: updates.completed_at ?? updates.submitted_at,
      time_taken: updates.time_taken,
      current_question_index: updates.current_question_index,
      answers: updates.answers,
      updated_at: ts,
    });
  }

  async saveResult(
    data: Omit<ExamResultRow, 'id' | 'created_at'>
  ): Promise<ExamResultRow> {
    const ts = new Date().toISOString();
    const id = crypto.randomUUID();
    const row: ExamResultRow = {
      ...data,
      id,
      percentage: data.percentage ?? 0,
      passed: Boolean(data.passed),
      time_taken: data.time_taken ?? 0,
      answers: data.answers ?? [],
      created_at: ts,
    };

    const existing = (await this.kv.get<ExamResultRow[]>(USER_RESULTS_KEY(row.user_id))) ?? [];
    await this.kv.set(
      USER_RESULTS_KEY(row.user_id),
      [row, ...existing].slice(0, 100),
      FAILOVER_TTL_SECONDS
    );

    await this.enqueueOutbox('upsert_result', `upsert_result:${id}`, {
      id: row.id,
      exam_id: row.exam_id,
      user_id: row.user_id,
      score: row.score,
      total_questions: row.total_questions,
      correct_answers: row.correct_answers,
      percentage: row.percentage,
      passed: row.passed,
      time_taken: row.time_taken,
      answers: row.answers,
      feedback: row.feedback ?? null,
      created_at: row.created_at,
    });

    return row;
  }

  async getExamHistory(
    userId: string,
    page: number,
    limit: number,
    subject?: string,
    sortBy = 'created_at'
  ): Promise<Page<ExamResultRow & { exam?: Partial<ExamRow> }>> {
    const results = (await this.kv.get<ExamResultRow[]>(USER_RESULTS_KEY(userId))) ?? [];
    const hydrated = await Promise.all(
      results.map(async (r) => {
        const exam = await this.kv.get<ExamRow>(EXAM_KEY(r.exam_id));
        return {
          ...r,
          exam: exam
            ? { title: exam.title, type: exam.type, difficulty: exam.difficulty }
            : undefined,
        };
      })
    );

    const filtered = subject
      ? hydrated.filter((item) =>
          (item.exam?.title || '').toLowerCase().includes(subject.toLowerCase())
        )
      : hydrated;

    filtered.sort((a, b) => {
      if (sortBy === 'percentage') return (b.percentage ?? 0) - (a.percentage ?? 0);
      if (sortBy === 'score') return (b.score ?? 0) - (a.score ?? 0);
      return (b.created_at || '').localeCompare(a.created_at || '');
    });

    const offset = (page - 1) * limit;
    return {
      data: filtered.slice(offset, offset + limit),
      total: filtered.length,
    };
  }

  async upsertUserProfile(_userId: string, _updates: Partial<UserProfileRow>): Promise<void> {
    return;
  }

  // ── Idempotent Outbox Drain Worker ────────────────────────────────────────

  private async replayOperation(db: SupabaseClient, item: OutboxOperation): Promise<void> {
    const p = item.payload;
    switch (item.op) {
      case 'upsert_exam': {
        let { error } = await db.from('clerk_exams').upsert([p], { onConflict: 'id' });
        if (error && /(is_public|course_code|course_title|creator_display_name|topics|attempt_count)/i.test(error.message || '')) {
          const {
            is_public: _ip,
            course_code: _cc,
            course_title: _ct,
            creator_display_name: _cd,
            creator_avatar_seed: _ca,
            topics: _tp,
            attempt_count: _ac,
            ...basePayload
          } = p;
          const retry = await db.from('clerk_exams').upsert([basePayload], { onConflict: 'id' });
          error = retry.error;
        }
        if (error) throw error;
        return;
      }

      case 'update_exam_metadata': {
        const { id, user_id, ...patch } = p;
        let { error } = await db
          .from('clerk_exams')
          .update(patch)
          .eq('id', id)
          .eq('user_id', user_id);
        if (error && /(course_code|course_title|topics)/i.test(error.message || '')) {
          const corePatch: Record<string, any> = { updated_at: patch.updated_at };
          if (typeof patch.title === 'string') corePatch.title = patch.title;
          if (typeof patch.description === 'string') corePatch.description = patch.description;
          const retry = await db
            .from('clerk_exams')
            .update(corePatch)
            .eq('id', id)
            .eq('user_id', user_id);
          error = retry.error;
        }
        if (error) throw error;
        return;
      }

      case 'update_exam_status': {
        const { id, user_id, ...patch } = p;
        const { error } = await db
          .from('clerk_exams')
          .update(patch)
          .eq('id', id)
          .eq('user_id', user_id);
        if (error) throw error;
        return;
      }

      case 'upsert_questions': {
        const rows: Record<string, any>[] = Array.isArray(p.rows) ? p.rows : [];
        if (rows.length === 0) return;
        let { error } = await db.from('clerk_questions').upsert(rows, { onConflict: 'id' });
        if (error && /metadata/i.test(error.message || '')) {
          const withoutMeta = rows.map(({ metadata: _m, ...rest }) => rest);
          const retry = await db.from('clerk_questions').upsert(withoutMeta, { onConflict: 'id' });
          error = retry.error;
        }
        if (error) throw error;
        return;
      }

      case 'upsert_session': {
        const { error } = await db.from('clerk_exam_sessions').upsert([p], { onConflict: 'id' });
        if (error) throw error;
        return;
      }

      case 'update_session': {
        const { id, user_id, ...rawPatch } = p;
        const safePatch: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(rawPatch)) {
          if (v !== undefined) safePatch[k] = v;
        }
        const { error } = await db
          .from('clerk_exam_sessions')
          .update(safePatch)
          .eq('id', id)
          .eq('user_id', user_id);
        if (error) throw error;
        return;
      }

      case 'upsert_result': {
        const { error } = await db.from('clerk_exam_results').upsert([p], { onConflict: 'id' });
        if (error) throw error;
        return;
      }

      case 'increment_attempts': {
        await db.rpc('increment_marketplace_exam_attempts', { p_exam_id: p.examId });
        return;
      }

      case 'delete_exam': {
        await db.from('clerk_questions').delete().eq('exam_id', p.id).eq('user_id', p.user_id);
        await db.from('clerk_exam_results').delete().eq('exam_id', p.id).eq('user_id', p.user_id);
        await db.from('clerk_exam_sessions').delete().eq('exam_id', p.id).eq('user_id', p.user_id);
        const { error } = await db
          .from('clerk_exams')
          .delete()
          .eq('id', p.id)
          .eq('user_id', p.user_id);
        if (error) throw error;
        return;
      }
    }
  }

  async drainOutbox(db: SupabaseClient): Promise<OutboxDrainSummary> {
    if (this.isDraining) {
      const stats = await this.getOutboxStats();
      return { drained: 0, remaining: stats.pendingCount, supabaseReachable: true };
    }

    const queue = (await this.kv.get<OutboxOperation[]>(OUTBOX_KEY)) ?? [];
    if (queue.length === 0) {
      return { drained: 0, remaining: 0, supabaseReachable: true };
    }

    this.isDraining = true;
    try {
      // Lightweight reachability probe before replaying queued writes
      const probe = await db.from('clerk_exams').select('id').limit(1);
      if (probe.error && isSupabaseOutageError(probe.error)) {
        return { drained: 0, remaining: queue.length, supabaseReachable: false };
      }

      // Order strictly by FK dependency priority, then original timestamp
      const ordered = [...queue].sort(
        (a, b) => a.priority - b.priority || a.createdAt.localeCompare(b.createdAt)
      );

      let drained = 0;
      const remaining: OutboxOperation[] = [];

      for (let i = 0; i < ordered.length; i++) {
        const item = ordered[i];
        try {
          await this.replayOperation(db, item);
          drained += 1;
          this.totalDrained += 1;
        } catch (err: any) {
          if (isSupabaseOutageError(err)) {
            // Supabase went back down mid-drain; preserve this + all later ops cleanly
            remaining.push(...ordered.slice(i));
            await this.kv.set(OUTBOX_KEY, remaining, FAILOVER_TTL_SECONDS);
            logger.warn('[RedisFailoverStore] Outbox drain paused: Supabase unavailable again', {
              drained,
              remaining: remaining.length,
              error: err?.message,
            });
            return { drained, remaining: remaining.length, supabaseReachable: false };
          }
          // Non-outage error on a single operation (e.g. deleted parent): log and drop so it doesn't poison the queue
          logger.error('[RedisFailoverStore] Dropping non-recoverable outbox item', {
            op: item.op,
            idempotencyKey: item.idempotencyKey,
            error: err?.message,
          });
        }
      }

      await this.kv.set(OUTBOX_KEY, remaining, FAILOVER_TTL_SECONDS);
      this.pendingHint = remaining.length > 0;
      this.lastDrainAt = new Date().toISOString();
      if (drained > 0) {
        logger.info('[RedisFailoverStore] Idempotent outbox replay completed', {
          drained,
          remaining: remaining.length,
        });
      }
      return { drained, remaining: remaining.length, supabaseReachable: true };
    } finally {
      this.isDraining = false;
    }
  }

  startBackgroundDrain(db: SupabaseClient, intervalMs = 30_000): void {
    if (this.drainTimer) return;
    this.drainTimer = setInterval(() => {
      void this.drainOutbox(db).catch((err) => {
        logger.warn('[RedisFailoverStore] Background drain tick error', { error: err?.message });
      });
    }, intervalMs);
    this.drainTimer.unref();
  }

  stopBackgroundDrain(): void {
    if (this.drainTimer) {
      clearInterval(this.drainTimer);
      this.drainTimer = null;
    }
  }
}

export default RedisFailoverStoreAdapter;
