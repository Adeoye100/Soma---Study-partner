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
});
