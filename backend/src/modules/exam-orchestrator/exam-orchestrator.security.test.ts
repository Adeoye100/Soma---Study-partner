import { ExamOrchestrator } from './index';
import { InMemoryStoreAdapter } from '@/adapters/store/in-memory.adapter';
import { fakeGenerateExam, fakeEvaluateAnswer } from '@/adapters/ai/fake-ai.adapter';

describe('ExamOrchestrator Security & Ownership Isolation', () => {
  let store: InMemoryStoreAdapter;
  let orchestrator: ExamOrchestrator;

  const userA = 'user-a-uuid';
  const userB = 'user-b-uuid';

  beforeEach(() => {
    store = new InMemoryStoreAdapter();
    orchestrator = new ExamOrchestrator(store, fakeGenerateExam, fakeEvaluateAnswer);
  });

  it('generates an exam owned by User A', async () => {
    const output = await orchestrator.generate({
      userId: userA,
      topics: 'Physics, Mechanics',
      type: 'OBJECTIVE',
      difficulty: 'medium',
      numQuestions: 2,
      timeLimit: 30,
      materials: [{ content: 'Newtonian mechanics deals with forces and motion.', mimeType: 'text/plain' }],
    });

    expect(output.exam.id).toBeDefined();
    const storedExam = await store.getExam(output.exam.id, userA);
    expect(storedExam?.user_id).toBe(userA);
  });

  it('refuses submission from User B for User A exam', async () => {
    const generated = await orchestrator.generate({
      userId: userA,
      topics: 'Biology',
      type: 'OBJECTIVE',
      difficulty: 'easy',
      numQuestions: 2,
      timeLimit: 20,
      materials: [{ content: 'Cell biology basics.', mimeType: 'text/plain' }],
    });

    const examId = generated.exam.id;
    const questions = await store.getQuestions(examId, userA);

    // User B attempts to submit answers for User A's exam
    await expect(
      orchestrator.submit({
        examId,
        userId: userB,
        answers: [{ questionId: questions[0].id, selectedOption: 'A' }],
      })
    ).rejects.toThrow(/Unauthorized/);
  });

  it('refuses evaluation from User B for User A exam and never mutates User A state (H-01, H-02)', async () => {
    const generated = await orchestrator.generate({
      userId: userA,
      topics: 'Biology',
      type: 'OBJECTIVE',
      difficulty: 'easy',
      numQuestions: 2,
      timeLimit: 20,
      materials: [{ content: 'Cell biology basics.', mimeType: 'text/plain' }],
    });

    const examId = generated.exam.id;
    const questions = await store.getQuestions(examId, userA);

    await expect(
      orchestrator.evaluate({
        examId,
        userId: userB,
        answers: { [questions[0].id]: 'Forged Answer' },
        questions: [
          {
            id: questions[0].id,
            correct_answer: 'Forged Answer',
            points: 999,
          },
        ],
      })
    ).rejects.toMatchObject({ status: 403 });

    // No result or session persisted for User B
    expect(store.results.size).toBe(0);
    expect(store.sessions.size).toBe(0);
  });

  it('ignores client-supplied answer keys and points during evaluation (H-01)', async () => {
    const generated = await orchestrator.generate({
      userId: userA,
      topics: 'Physics',
      type: 'OBJECTIVE',
      difficulty: 'medium',
      numQuestions: 2,
      timeLimit: 20,
      materials: [{ content: 'Thermodynamics and entropy principles.', mimeType: 'text/plain' }],
    });

    const examId = generated.exam.id;
    const storedQuestions = await store.getQuestions(examId, userA);
    const wrongAnswer = 'DEFINITELY_NOT_THE_STORED_KEY';

    const evalOutput = await orchestrator.evaluate({
      examId,
      userId: userA,
      answers: {
        [storedQuestions[0].id]: wrongAnswer,
        [storedQuestions[1].id]: storedQuestions[1].correct_answer,
      },
      // Attacker attempts to override correct_answer and inflate points
      questions: storedQuestions.map((q) => ({
        id: q.id,
        correct_answer: wrongAnswer,
        points: 5000,
      })),
    });

    const expectedMaxScore = storedQuestions.reduce((s, q) => s + (q.points ?? 10), 0);
    const expectedScore = storedQuestions[1].points ?? 10;

    expect(evalOutput.totalQuestions).toBe(2);
    expect(evalOutput.maxScore).toBe(expectedMaxScore);
    expect(evalOutput.correctCount).toBe(1);
    expect(evalOutput.score).toBe(expectedScore);
    expect(evalOutput.scorePercent).toBe(50);
    expect(evalOutput.results[0].isCorrect).toBe(false);
    expect(evalOutput.results[0].correctAnswer).toBe(storedQuestions[0].correct_answer);
    expect(evalOutput.results[1].isCorrect).toBe(true);
  });

  it('enforces owner predicates directly on SomaStore mutations and question reads (H-02)', async () => {
    const generated = await orchestrator.generate({
      userId: userA,
      topics: 'History',
      type: 'OBJECTIVE',
      difficulty: 'easy',
      numQuestions: 2,
      timeLimit: 15,
      materials: [{ content: 'Ancient Mediterranean trade routes.', mimeType: 'text/plain' }],
    });

    const examId = generated.exam.id;
    const session = await store.createSession({
      exam_id: examId,
      user_id: userA,
      status: 'in_progress',
      started_at: new Date().toISOString(),
    });

    // Cross-owner direct store calls must be blocked / return empty
    expect(await store.getExam(examId, userB)).toBeNull();
    expect(await store.getQuestions(examId, userB)).toEqual([]);

    await store.updateExamStatus(examId, userB, 'failed', { tampered: true });
    expect((await store.getExam(examId, userA))?.status).toBe('completed');

    await store.updateSession(session.id, userB, { status: 'abandoned', score: 0 });
    expect((await store.getActiveSession(examId, userA))?.status).toBe('in_progress');

    await store.deleteExam(examId, userB);
    expect(await store.getExam(examId, userA)).not.toBeNull();
  });

  it('refuses deletion from User B for User A exam', async () => {
    const generated = await orchestrator.generate({
      userId: userA,
      topics: 'Chemistry',
      type: 'OBJECTIVE',
      difficulty: 'hard',
      numQuestions: 2,
      timeLimit: 25,
      materials: [{ content: 'Organic reactions and mechanisms.', mimeType: 'text/plain' }],
    });

    const examId = generated.exam.id;

    // User B attempts to delete User A's exam
    await expect(orchestrator.deleteExam(examId, userB)).rejects.toThrow(/Unauthorized/);

    // Exam should still exist
    const stillThere = await store.getExam(examId, userA);
    expect(stillThere).not.toBeNull();
  });

  it('allows User A to successfully delete their own exam', async () => {
    const generated = await orchestrator.generate({
      userId: userA,
      topics: 'Math',
      type: 'OBJECTIVE',
      difficulty: 'medium',
      numQuestions: 2,
      timeLimit: 15,
      materials: [{ content: 'Linear algebra fundamentals.', mimeType: 'text/plain' }],
    });

    const examId = generated.exam.id;

    // User A deletes their own exam
    await orchestrator.deleteExam(examId, userA);

    // Exam should now be gone
    const deleted = await store.getExam(examId, userA);
    expect(deleted).toBeNull();
  });
});
