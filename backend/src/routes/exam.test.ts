import crypto from 'crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';

jest.mock('@/services/geminiService', () => ({
  generateExam: jest.fn().mockResolvedValue([
    {
      question_text: 'Which MySQL storage engine supports ACID transactions and foreign keys?',
      question_type: 'OBJECTIVE',
      options: ['MyISAM', 'InnoDB', 'MEMORY', 'CSV'],
      correct_answer: 'InnoDB',
      explanation: 'InnoDB supports ACID transactions, row-level locking, and foreign keys.',
      difficulty: 'medium',
      topic: 'MySQL Storage Engines',
      order_index: 0,
      points: 10,
      subject: 'MySQL',
    },
  ]),
  evaluateAnswer: jest.fn().mockResolvedValue({
    score: 10,
    feedback: 'Correct explanation.',
    isCorrect: true,
    topic: 'MySQL',
  }),
}));

import examRouter from './exam';
import { dailyExamLimitService } from '@/services/dailyExamLimitService';

const app = express();
app.use(express.json());
app.use('/api/exam', examRouter);

describe('Exam Routes (Clerk RS256 Authentication)', () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  const originalClerkJwtKey = process.env.CLERK_JWT_KEY;

  beforeAll(() => {
    process.env.CLERK_JWT_KEY = publicKey;
  });

  beforeEach(() => {
    dailyExamLimitService.resetForTesting();
  });

  afterAll(() => {
    if (originalClerkJwtKey === undefined) {
      delete process.env.CLERK_JWT_KEY;
    } else {
      process.env.CLERK_JWT_KEY = originalClerkJwtKey;
    }
  });

  function signClerkToken(sub: string, email: string): string {
    return jwt.sign({ sub, email, sid: `sess_${sub}` }, privateKey, {
      algorithm: 'RS256',
      expiresIn: '5m',
      keyid: 'exam_test_kid',
    });
  }

  it('generates and evaluates an exam for a Clerk user without hitting Supabase RLS/UUID 500 errors', async () => {
    const token = signClerkToken('user_clerk_exam_001', 'learner@somma.app');

    const genRes = await request(app)
      .post('/api/exam/generate')
      .set('Authorization', `Bearer ${token}`)
      .send({
        title: 'MySQL Mastery Assessment',
        topics: 'MySQL Storage Engines, Indexing',
        subject: 'MySQL',
        type: 'OBJECTIVE',
        difficulty: 'medium',
        numQuestions: 1,
        timeLimit: 10,
        materials: [
          {
            content: 'InnoDB is the default transactional storage engine in MySQL.',
            mimeType: 'application/pdf',
            filename: 'MySQLNotesForProfessionals.pdf',
          },
        ],
      });

    expect(genRes.status).toBe(201);
    expect(genRes.body.exam?.id).toBeDefined();
    expect(genRes.body.questions).toHaveLength(1);

    const examId = genRes.body.exam.id;
    const questionId = genRes.body.questions[0].id;

    // Evaluate using the returned examId and questionId (without client sending correct_answer)
    const evalRes = await request(app)
      .post('/api/exam/evaluate')
      .set('Authorization', `Bearer ${token}`)
      .send({
        examId,
        answers: { [questionId]: 'InnoDB' },
        questions: [
          {
            id: questionId,
            question_text: genRes.body.questions[0].question,
            question_type: 'OBJECTIVE',
            options: genRes.body.questions[0].options,
            topic: genRes.body.questions[0].topic,
            points: 10,
          },
        ],
      });

    expect(evalRes.status).toBe(200);
    expect(evalRes.body.success).toBe(true);
    expect(evalRes.body.correctCount).toBe(1);
    expect(evalRes.body.scorePercent).toBe(100);

    // Another Clerk user must not be able to read this exam
    const otherToken = signClerkToken('user_clerk_other_002', 'other@somma.app');
    const getOtherRes = await request(app)
      .get(`/api/exam/${examId}`)
      .set('Authorization', `Bearer ${otherToken}`);

    expect(getOtherRes.status).toBe(404);
  });

  it('enforces a strict 3-exams-per-day limit for regular students', async () => {
    const studentToken = signClerkToken('user_student_capped', 'regular.student@university.edu');

    const initialQuota = await request(app)
      .get('/api/exam/quota')
      .set('Authorization', `Bearer ${studentToken}`);

    expect(initialQuota.status).toBe(200);
    expect(initialQuota.body.quota).toMatchObject({
      limit: 3,
      used: 0,
      remaining: 3,
      isUnlimited: false,
    });

    for (let i = 1; i <= 3; i++) {
      const res = await request(app)
        .post('/api/exam/generate')
        .set('Authorization', `Bearer ${studentToken}`)
        .send({
          title: `Daily Exam Attempt ${i}`,
          topics: `Topic ${i} Databases`,
          subject: 'Databases',
          type: 'OBJECTIVE',
          difficulty: 'medium',
          numQuestions: 1,
          timeLimit: 10,
          materials: [
            {
              content: `Unique study material block number ${i} about relational indexing and transactions.`,
              mimeType: 'application/pdf',
              filename: `notes_${i}.pdf`,
            },
          ],
        });

      expect(res.status).toBe(201);
      expect(res.body.quota.used).toBe(i);
      expect(res.body.quota.remaining).toBe(3 - i);
    }

    // 4th exam on the same day must be blocked with HTTP 429
    const fourthRes = await request(app)
      .post('/api/exam/generate')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({
        title: 'Daily Exam Attempt 4',
        topics: 'Topic 4 Databases',
        subject: 'Databases',
        type: 'OBJECTIVE',
        difficulty: 'medium',
        numQuestions: 1,
        timeLimit: 10,
        materials: [
          {
            content: 'Unique study material block number 4 about query plans.',
            mimeType: 'application/pdf',
            filename: 'notes_4.pdf',
          },
        ],
      });

    expect(fourthRes.status).toBe(429);
    expect(fourthRes.body.code).toBe('DAILY_EXAM_LIMIT_REACHED');
    expect(fourthRes.body.quota.remaining).toBe(0);
  });

  it('grants unlimited daily exams to adeoyeopeyemi951@gmail.com and adeptswe@gmail.com', async () => {
    const exemptAccounts = [
      { sub: 'user_admin_primary', email: 'adeoyeopeyemi951@gmail.com' },
      { sub: 'user_testing_exempt', email: 'adeptswe@gmail.com' },
    ];

    for (const acct of exemptAccounts) {
      const token = signClerkToken(acct.sub, acct.email);

      const quotaRes = await request(app)
        .get('/api/exam/quota')
        .set('Authorization', `Bearer ${token}`);

      expect(quotaRes.status).toBe(200);
      expect(quotaRes.body.quota.isUnlimited).toBe(true);
      expect(quotaRes.body.quota.limit).toBeNull();

      // Must be allowed to exceed 3 exams in a single day (test 4 consecutive exams)
      for (let i = 1; i <= 4; i++) {
        const res = await request(app)
          .post('/api/exam/generate')
          .set('Authorization', `Bearer ${token}`)
          .send({
            title: `${acct.sub} Exam ${i}`,
            topics: `Exempt Topic ${i}`,
            subject: 'Computer Science',
            type: 'OBJECTIVE',
            difficulty: 'medium',
            numQuestions: 1,
            timeLimit: 10,
            materials: [
              {
                content: `Exempt material ${acct.sub} iteration ${i} covering distributed consensus.`,
                mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                filename: `study_${i}.docx`,
              },
            ],
          });

        expect(res.status).toBe(201);
        expect(res.body.quota.isUnlimited).toBe(true);
      }
    }
  });

  it('persists evaluated exams into GET /api/exam/history with timeTaken and topic evaluations', async () => {
    const token = signClerkToken('user_analytics_history', 'adeptswe@gmail.com');

    const genRes = await request(app)
      .post('/api/exam/generate')
      .set('Authorization', `Bearer ${token}`)
      .send({
        title: 'InnoDB Deep Dive',
        topics: 'MySQL',
        subject: 'MySQL',
        type: 'OBJECTIVE',
        difficulty: 'medium',
        numQuestions: 1,
        timeLimit: 10,
        materials: [
          {
            content: 'InnoDB supports ACID transactions and foreign key constraints in MySQL.',
            mimeType: 'application/pdf',
            filename: 'mysql_innodb.pdf',
          },
        ],
      });

    expect(genRes.status).toBe(201);
    const examId = genRes.body.exam.id;
    const question = genRes.body.questions[0];

    const evalRes = await request(app)
      .post('/api/exam/evaluate')
      .set('Authorization', `Bearer ${token}`)
      .send({
        examId,
        timeTaken: 95,
        answers: { [question.id]: 'InnoDB' },
        questions: [
          {
            id: question.id,
            question_text: question.question,
            question_type: 'OBJECTIVE',
            options: question.options,
            topic: question.topic,
            points: 10,
          },
        ],
      });

    expect(evalRes.status).toBe(200);
    expect(evalRes.body.results[0].isCorrect).toBe(true);

    const historyRes = await request(app)
      .get('/api/exam/history')
      .set('Authorization', `Bearer ${token}`);

    expect(historyRes.status).toBe(200);
    expect(historyRes.body.exams.length).toBeGreaterThanOrEqual(1);
    const record = historyRes.body.exams.find((e: any) => e.examId === examId);
    expect(record).toBeDefined();
    expect(record.percentage).toBe(100);
    expect(record.timeTaken).toBe(95);
    expect(record.evaluations).toHaveLength(1);
    expect(record.evaluations[0].topic).toBe('MySQL Storage Engines');
  });

  it('caps regular students at 3 materials while allowing exempt admin accounts unlimited materials', async () => {
    const studentToken = signClerkToken('user_max_materials_regular', 'student.capped@university.edu');
    const adminToken = signClerkToken('user_max_materials_admin', 'adeoyeopeyemi951@gmail.com');

    const threeMaterials = [1, 2, 3].map((n) => ({
      content: `Study note block number ${n} covering data structures and algorithms.`,
      mimeType: 'text/plain',
      filename: `notes_${n}.txt`,
    }));

    const studentQuota = await request(app)
      .get('/api/exam/quota')
      .set('Authorization', `Bearer ${studentToken}`);
    expect(studentQuota.status).toBe(200);
    expect(studentQuota.body.quota).toMatchObject({
      maxMaterials: 3,
      maxFileSizeMb: 50,
      isUnlimited: false,
    });

    const studentOkRes = await request(app)
      .post('/api/exam/generate')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({
        title: 'Three Materials Exam',
        topics: 'Data Structures',
        subject: 'Computer Science',
        type: 'OBJECTIVE',
        difficulty: 'medium',
        numQuestions: 2,
        timeLimit: 10,
        materials: threeMaterials,
      });

    expect(studentOkRes.status).toBe(201);

    const fourMaterials = [
      ...threeMaterials,
      {
        content: 'Study note block number 4 covering graph traversal and shortest paths.',
        mimeType: 'text/plain',
        filename: 'notes_4.txt',
      },
    ];

    const studentBlockedRes = await request(app)
      .post('/api/exam/generate')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({
        title: 'Four Materials Exam',
        topics: 'Data Structures',
        subject: 'Computer Science',
        type: 'OBJECTIVE',
        difficulty: 'medium',
        numQuestions: 2,
        timeLimit: 10,
        materials: fourMaterials,
      });

    expect(studentBlockedRes.status).toBe(400);
    expect(studentBlockedRes.body.message).toBe('You can attach up to 3 study materials at a time.');

    const adminQuota = await request(app)
      .get('/api/exam/quota')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminQuota.status).toBe(200);
    expect(adminQuota.body.quota).toMatchObject({
      maxMaterials: null,
      maxFileSizeMb: 100,
      isUnlimited: true,
    });

    const fiveMaterials = [
      ...fourMaterials,
      {
        content: 'Study note block number 5 covering dynamic programming and greedy algorithms.',
        mimeType: 'text/plain',
        filename: 'notes_5.txt',
      },
    ];

    const adminOkRes = await request(app)
      .post('/api/exam/generate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        title: 'Admin Five Materials Exam',
        topics: 'Algorithms',
        subject: 'Computer Science',
        type: 'OBJECTIVE',
        difficulty: 'medium',
        numQuestions: 2,
        timeLimit: 10,
        materials: fiveMaterials,
      });

    expect(adminOkRes.status).toBe(201);
  });

  it('rejects foreign examId and ignores client-supplied answer keys on POST /api/exam/evaluate (H-01)', async () => {
    const ownerToken = signClerkToken('user_eval_owner', 'owner@university.edu');
    const attackerToken = signClerkToken('user_eval_attacker', 'attacker@university.edu');

    const genRes = await request(app)
      .post('/api/exam/generate')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        title: 'MySQL Engines Security Test',
        topics: 'MySQL Storage Engines',
        subject: 'Databases',
        type: 'OBJECTIVE',
        difficulty: 'medium',
        numQuestions: 1,
        timeLimit: 10,
        materials: [
          {
            content: 'InnoDB is the default transactional storage engine in MySQL.',
            mimeType: 'text/plain',
            filename: 'mysql_notes.txt',
          },
        ],
      });

    expect(genRes.status).toBe(201);
    const examId = genRes.body.exam.id;
    const questionId = genRes.body.questions[0].id;

    // 1. Foreign user cannot evaluate owner's exam even with forged questions payload
    const foreignEval = await request(app)
      .post('/api/exam/evaluate')
      .set('Authorization', `Bearer ${attackerToken}`)
      .send({
        examId,
        answers: { [questionId]: 'InnoDB' },
        questions: [
          {
            id: questionId,
            correct_answer: 'InnoDB',
            points: 999,
          },
        ],
      });
    expect(foreignEval.status).toBe(403);

    // 2. Owner cannot forge a perfect score by supplying a bogus correct_answer or inflated points
    const forgedOwnerEval = await request(app)
      .post('/api/exam/evaluate')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        examId,
        answers: { [questionId]: 'MyISAM' },
        questions: [
          {
            id: questionId,
            correct_answer: 'MyISAM',
            correctAnswer: 'MyISAM',
            points: 999,
          },
        ],
      });

    expect(forgedOwnerEval.status).toBe(200);
    expect(forgedOwnerEval.body.correctCount).toBe(0);
    expect(forgedOwnerEval.body.score).toBe(0);
    expect(forgedOwnerEval.body.maxScore).toBe(10);
    expect(forgedOwnerEval.body.scorePercent).toBe(0);
    expect(forgedOwnerEval.body.results[0].isCorrect).toBe(false);
    expect(forgedOwnerEval.body.results[0].correctAnswer).toBe('InnoDB');
  });
});
