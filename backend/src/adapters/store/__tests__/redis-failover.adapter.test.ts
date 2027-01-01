import {
  FailoverKvClient,
  isSupabaseOutageError,
  RedisFailoverStoreAdapter,
} from '@/adapters/store/redis-failover.adapter';
import { ClerkSupabaseStoreAdapter } from '@/adapters/store/clerk-supabase.adapter';
import { DatabaseError } from '@/shared/errors';
import type { ExamRow, QuestionRow } from '@/seams/soma-store';

class MemoryKvClient implements FailoverKvClient {
  private readonly store = new Map<string, string>();

  async get<T>(key: string): Promise<T | null> {
    const raw = this.store.get(key);
    if (raw === undefined) return null;
    return JSON.parse(raw) as T;
  }

  async set(key: string, value: unknown): Promise<void> {
    if (value === null) {
      this.store.delete(key);
      return;
    }
    this.store.set(key, JSON.stringify(value));
  }
}

interface RecordedCall {
  table: string;
  action: 'upsert' | 'update' | 'delete' | 'select' | 'insert' | 'rpc';
  payload?: any;
  options?: any;
}

function makeMockSupabase(behavior: {
  outage?: boolean;
  failOnTable?: string;
  failError?: Record<string, any>;
  publicExams?: ExamRow[];
  publicQuestions?: QuestionRow[];
  recordedCalls?: RecordedCall[];
}) {
  const calls = behavior.recordedCalls ?? [];
  const outageErr = { message: '503 Service Unavailable: database under maintenance', status: 503 };

  const makeChain = (table: string) => {
    let action: RecordedCall['action'] = 'select';
    let payload: any;
    let options: any;

    const resolveResult = () => {
      calls.push({ table, action, payload, options });

      if (behavior.outage) {
        return { data: null, error: outageErr, count: 0 };
      }

      if (behavior.failOnTable === table && behavior.failError) {
        return { data: null, error: behavior.failError, count: 0 };
      }

      if (action === 'select') {
        if (table === 'clerk_exams') {
          if (behavior.publicExams && behavior.publicExams.length > 0) {
            return {
              data: behavior.publicExams,
              error: null,
              count: behavior.publicExams.length,
            };
          }
          return { data: null, error: { code: 'PGRST116', message: 'Not found' }, count: 0 };
        }
        if (table === 'clerk_questions') {
          return { data: behavior.publicQuestions ?? [], error: null, count: (behavior.publicQuestions ?? []).length };
        }
        return { data: [], error: null, count: 0 };
      }

      return { data: Array.isArray(payload) ? payload[0] : payload ?? {}, error: null };
    };

    const chain: any = {
      select() {
        if (action === 'select') action = 'select';
        return chain;
      },
      insert(rows: any) {
        action = 'insert';
        payload = rows;
        return chain;
      },
      upsert(rows: any, opts?: any) {
        action = 'upsert';
        payload = rows;
        options = opts;
        return chain;
      },
      update(patch: any) {
        action = 'update';
        payload = patch;
        return chain;
      },
      delete() {
        action = 'delete';
        return chain;
      },
      eq() {
        return chain;
      },
      ilike() {
        return chain;
      },
      or() {
        return chain;
      },
      order() {
        return chain;
      },
      range() {
        return Promise.resolve(resolveResult());
      },
      limit() {
        return Promise.resolve(resolveResult());
      },
      single() {
        const res = resolveResult();
        if (Array.isArray(res.data)) {
          return Promise.resolve({ ...res, data: res.data[0] ?? null });
        }
        return Promise.resolve(res);
      },
      then(resolve: any, reject: any) {
        return Promise.resolve(resolveResult()).then(resolve, reject);
      },
    };
    return chain;
  };

  return {
    from(table: string) {
      return makeChain(table);
    },
    rpc(name: string, args: any) {
      calls.push({ table: name, action: 'rpc', payload: args });
      if (behavior.outage) {
        return Promise.resolve({ data: null, error: outageErr });
      }
      return Promise.resolve({ data: 2, error: null });
    },
  } as any;
}

describe('isSupabaseOutageError', () => {
  it('returns true for transient maintenance, network, 5xx, and Postgres outage errors', () => {
    expect(isSupabaseOutageError(new Error('TypeError: fetch failed'))).toBe(true);
    expect(isSupabaseOutageError({ status: 503, message: 'Service Unavailable' })).toBe(true);
    expect(isSupabaseOutageError({ code: '57P01', message: 'terminating connection due to administrator command' })).toBe(true);
    expect(isSupabaseOutageError({ code: 'PGRST000', message: 'Could not query the database for the schema cache' })).toBe(true);
    expect(
      isSupabaseOutageError(
        new DatabaseError('Failed to create Clerk exam: 502 Bad Gateway', {
          error: { status: 502, message: 'Bad Gateway' },
        })
      )
    ).toBe(true);
  });

  it('returns false for logical 4xx validation or ownership errors', () => {
    expect(isSupabaseOutageError(null)).toBe(false);
    expect(isSupabaseOutageError(new Error('invalid input syntax for type uuid'))).toBe(false);
    expect(isSupabaseOutageError({ status: 400, code: '22P02', message: 'Bad Request' })).toBe(false);
    expect(isSupabaseOutageError({ code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' })).toBe(false);
    expect(isSupabaseOutageError(new DatabaseError('Owner userId is required'))).toBe(false);
  });
});

describe('RedisFailoverStoreAdapter + ClerkSupabaseStoreAdapter', () => {
  it('mirrors healthy Marketplace catalog and serves it seamlessly during Supabase outage', async () => {
    const kv = new MemoryKvClient();
    const failover = new RedisFailoverStoreAdapter(kv);

    const healthyExam: ExamRow = {
      id: '11111111-1111-4111-8111-111111111111',
      user_id: 'user_clerk_creator',
      title: 'CSC 301 Data Structures',
      description: 'Trees, graphs, and sorting',
      type: 'OBJECTIVE',
      difficulty: 'medium',
      num_questions: 1,
      time_limit: 30,
      status: 'completed',
      is_public: true,
      course_code: 'CSC 301',
      course_title: 'CSC 301 Data Structures',
      creator_display_name: 'Adeoye E.',
      topics: ['Binary Trees', 'Sorting'],
      attempt_count: 5,
      created_at: '2027-01-04T10:00:00.000Z',
      updated_at: '2027-01-04T10:00:00.000Z',
    };
    const healthyQuestions: QuestionRow[] = [
      {
        id: '22222222-2222-4222-8222-222222222222',
        exam_id: healthyExam.id,
        user_id: 'user_clerk_creator',
        question_text: 'What is the top node of a binary tree called?',
        question_type: 'OBJECTIVE',
        options: ['Root node', 'Leaf node', 'Branch node', 'Sibling node'],
        correct_answer: 'Root node',
        explanation: 'The top node is the root node.',
        difficulty: 'easy',
        topic: 'Binary Trees',
        order_index: 0,
        points: 10,
        created_at: '2027-01-04T10:00:00.000Z',
      },
    ];

    const state = {
      outage: false,
      publicExams: [healthyExam],
      publicQuestions: healthyQuestions,
    };
    const db = makeMockSupabase(state);
    const store = new ClerkSupabaseStoreAdapter(db, failover, true);

    // 1. Healthy reads warm Redis mirror
    const listBefore = await store.listPublicExams({ page: 1, limit: 12, sort: 'recent' });
    expect(listBefore.total).toBe(1);
    const qsBefore = await store.getPublicQuestions(healthyExam.id);
    expect(qsBefore).toHaveLength(1);
    // Allow fire-and-forget mirror microtasks to settle
    await new Promise((r) => setTimeout(r, 15));

    // 2. Simulate Supabase maintenance window (503 outage)
    state.outage = true;

    const listDuringOutage = await store.listPublicExams({ page: 1, limit: 12, sort: 'recent' });
    expect(listDuringOutage.total).toBe(1);
    expect(listDuringOutage.data[0].course_code).toBe('CSC 301');

    const qsDuringOutage = await store.getPublicQuestions(healthyExam.id);
    expect(qsDuringOutage).toHaveLength(1);
    expect(qsDuringOutage[0].correct_answer).toBe('Root node');
  });

  it('does NOT swallow non-outage 4xx errors when outageOnlyFallback is true', async () => {
    const kv = new MemoryKvClient();
    const failover = new RedisFailoverStoreAdapter(kv);
    const db = makeMockSupabase({
      outage: false,
      failOnTable: 'clerk_exams',
      failError: { code: '22P02', status: 400, message: 'invalid input syntax' },
    });
    const store = new ClerkSupabaseStoreAdapter(db, failover, true);

    await expect(
      store.createExam({
        user_id: 'user_clerk_1',
        title: 'Invalid Exam',
        type: 'OBJECTIVE',
        difficulty: 'easy',
        num_questions: 5,
      })
    ).rejects.toThrow(/Failed to create Clerk exam/);
  });

  it('buffers exam, questions, session, and result during outage and drains idempotently in FK order', async () => {
    const kv = new MemoryKvClient();
    const failover = new RedisFailoverStoreAdapter(kv);
    const calls: RecordedCall[] = [];
    const state = { outage: true, recordedCalls: calls };
    const db = makeMockSupabase(state);
    const store = new ClerkSupabaseStoreAdapter(db, failover, true);

    // Full student lifecycle during Supabase maintenance window
    const createdExam = await store.createExam({
      user_id: 'user_clerk_student',
      title: 'MTH 201 Linear Algebra',
      type: 'OBJECTIVE',
      difficulty: 'medium',
      num_questions: 1,
      status: 'generating',
      is_public: true,
    });
    expect(createdExam.id).toMatch(/^[0-9a-f-]{36}$/i);

    const insertedQuestions = await store.insertQuestions([
      {
        exam_id: createdExam.id,
        user_id: 'user_clerk_student',
        question_text: 'What is the determinant of the 2x2 identity matrix?',
        question_type: 'OBJECTIVE',
        options: ['0', '1', '2', '-1'],
        correct_answer: '1',
        difficulty: 'easy',
        order_index: 0,
        points: 10,
      },
    ]);
    expect(insertedQuestions).toHaveLength(1);

    await store.updateExamMetadata(createdExam.id, 'user_clerk_student', {
      course_code: 'MTH 201',
      course_title: 'Linear Algebra',
      topics: ['Matrices', 'Determinants'],
    });
    await store.updateExamStatus(createdExam.id, 'user_clerk_student', 'completed');

    const session = await store.createSession({
      exam_id: createdExam.id,
      user_id: 'user_clerk_student',
      status: 'in_progress',
      started_at: new Date().toISOString(),
    });
    const result = await store.saveResult({
      exam_id: createdExam.id,
      user_id: 'user_clerk_student',
      score: 10,
      total_questions: 1,
      correct_answers: 1,
      percentage: 100,
      passed: true,
      time_taken: 45,
      answers: [],
    });

    // Student can immediately read back their own exam, questions, and history during outage
    const fetchedExam = await store.getExam(createdExam.id, 'user_clerk_student');
    expect(fetchedExam?.status).toBe('completed');
    expect(fetchedExam?.course_code).toBe('MTH 201');
    const fetchedQs = await store.getQuestions(createdExam.id, 'user_clerk_student');
    expect(fetchedQs).toHaveLength(1);
    const historyDuringOutage = await store.getExamHistory('user_clerk_student', 1, 10);
    expect(historyDuringOutage.total).toBe(1);
    expect(historyDuringOutage.data[0].id).toBe(result.id);

    const statsBeforeDrain = await failover.getOutboxStats();
    expect(statsBeforeDrain.pendingCount).toBe(6);

    // Supabase recovers! Even before drain finishes, read-your-own-writes still works
    state.outage = false;
    const examBeforeDrain = await store.getExam(createdExam.id, 'user_clerk_student');
    expect(examBeforeDrain?.id).toBe(createdExam.id);
    const historyBeforeDrain = await store.getExamHistory('user_clerk_student', 1, 10);
    expect(historyBeforeDrain.data.some((r) => r.id === result.id)).toBe(true);

    // Now run idempotent outbox drain
    calls.length = 0;
    const drainSummary = await failover.drainOutbox(db);
    expect(drainSummary).toEqual({
      drained: 6,
      remaining: 0,
      supabaseReachable: true,
    });
    expect(failover.hasPendingWrites()).toBe(false);

    // Verify strict FK dependency order and idempotent onConflict: 'id'
    const writeCalls = calls.filter((c) => c.action !== 'select');
    expect(writeCalls.map((c) => `${c.table}:${c.action}`)).toEqual([
      'clerk_exams:upsert',
      'clerk_exams:update',
      'clerk_exams:update',
      'clerk_questions:upsert',
      'clerk_exam_sessions:upsert',
      'clerk_exam_results:upsert',
    ]);
    expect(writeCalls[0].options).toEqual({ onConflict: 'id' });
    expect(writeCalls[3].options).toEqual({ onConflict: 'id' });
    expect(writeCalls[4].options).toEqual({ onConflict: 'id' });
    expect(writeCalls[5].options).toEqual({ onConflict: 'id' });
    expect(writeCalls[4].payload[0].id).toBe(session.id);

    // Running drainOutbox a second time is a strict no-op (idempotent)
    calls.length = 0;
    const secondDrain = await failover.drainOutbox(db);
    expect(secondDrain).toEqual({ drained: 0, remaining: 0, supabaseReachable: true });
    expect(calls).toHaveLength(0);
  });

  it('pauses mid-drain cleanly if Supabase drops again and completes on next tick', async () => {
    const kv = new MemoryKvClient();
    const failover = new RedisFailoverStoreAdapter(kv);

    const exam = await failover.createExam({
      user_id: 'user_clerk_2',
      title: 'PHY 101 Mechanics',
      type: 'OBJECTIVE',
      difficulty: 'easy',
      num_questions: 1,
    });
    await failover.insertQuestions([
      {
        exam_id: exam.id,
        user_id: 'user_clerk_2',
        question_text: 'SI unit of force?',
        question_type: 'OBJECTIVE',
        options: ['Newton', 'Joule', 'Watt', 'Pascal'],
        correct_answer: 'Newton',
        difficulty: 'easy',
        order_index: 0,
        points: 10,
      },
    ]);

    // Fail on clerk_questions with 503 during first drain
    const flakyDb = makeMockSupabase({
      outage: false,
      failOnTable: 'clerk_questions',
      failError: { status: 503, message: 'Service Unavailable' },
    });
    const first = await failover.drainOutbox(flakyDb);
    expect(first).toEqual({ drained: 1, remaining: 1, supabaseReachable: false });

    // Recover and finish second drain
    const healthyDb = makeMockSupabase({ outage: false });
    const second = await failover.drainOutbox(healthyDb);
    expect(second).toEqual({ drained: 1, remaining: 0, supabaseReachable: true });
  });
});
