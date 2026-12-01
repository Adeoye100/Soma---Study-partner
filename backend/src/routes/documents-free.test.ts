import crypto from 'crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';

// Jest's CJS VM disables native dynamic import() needed by pdfjs-dist's pdf.worker.mjs.
// Provide a lightweight pdf-parse v2 PDFParse shim that reads literal PDF text streams so
// we still exercise real Buffer magic-byte validation, FreeOcrService v2 API wiring, and Express routing.
jest.mock('pdf-parse', () => {
  class MockPDFParse {
    private buffer: Buffer;
    constructor(opts: { data: Buffer | Uint8Array }) {
      this.buffer = Buffer.from(opts.data);
    }
    async getText(_opts?: { first?: number; pageJoiner?: string }) {
      const raw = this.buffer.toString('utf8');
      const matches = Array.from(raw.matchAll(/\(([^)]+)\)\s*Tj/g)).map((m) => m[1]);
      return {
        text: matches.join(' '),
        total: 1,
        pages: [{ num: 1, text: matches.join(' ') }],
      };
    }
    async destroy() {
      return undefined;
    }
  }
  return { PDFParse: MockPDFParse };
});

import documentsRouter from './documents-free';

/**
 * Build a minimal standards-compliant single-page PDF 1.4 buffer containing selectable text.
 */
function buildMinimalPdfBuffer(text: string): Buffer {
  const escaped = text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  const stream = `BT\n/F1 12 Tf\n72 720 Td\n(${escaped}) Tj\nET\n`;

  const objects: string[] = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${Buffer.byteLength(stream, 'utf8')} >>\nstream\n${stream}endstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
  ];

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];

  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj;
  }

  const xrefOffset = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  return Buffer.from(pdf, 'utf8');
}

const app = express();
app.use('/api/documents', documentsRouter);

describe('POST /api/documents/extract-text (Clerk JWT + PDF extraction)', () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  const { privateKey: wrongPrivateKey } = crypto.generateKeyPairSync('rsa', {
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

  it('accepts a valid Clerk RS256 session token and extracts digital PDF text with pdf-parse v2', async () => {
    const clerkJwt = jwt.sign(
      {
        sub: 'user_clerk_test_001',
        email: 'learner@somma.app',
        sid: 'sess_test_123',
      },
      privateKey,
      {
        algorithm: 'RS256',
        expiresIn: '5m',
        keyid: 'test_kid_1',
      }
    );

    const pdfBuffer = buildMinimalPdfBuffer(
      'Chapter 1: Getting started with MySQL database architecture, relational indexing, and query optimization.'
    );

    const res = await request(app)
      .post('/api/documents/extract-text')
      .set('Authorization', `Bearer ${clerkJwt}`)
      .attach('file', pdfBuffer, {
        filename: 'MySQLNotesForProfessionals.pdf',
        contentType: 'application/pdf',
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.method).toBe('pdf-parse-digital');
    expect(res.body.data.text).toContain('MySQL database architecture');
    expect(res.body.extractedText).toContain('MySQL database architecture');
  });

  it('rejects a forged Clerk RS256 token signed with a different key', async () => {
    const forgedJwt = jwt.sign(
      {
        sub: 'user_attacker_999',
        email: 'attacker@example.com',
      },
      wrongPrivateKey,
      {
        algorithm: 'RS256',
        expiresIn: '5m',
        keyid: 'test_kid_1',
      }
    );

    const txtBuffer = Buffer.from('Unauthorized upload attempt');

    const res = await request(app)
      .post('/api/documents/extract-text')
      .set('Authorization', `Bearer ${forgedJwt}`)
      .attach('file', txtBuffer, {
        filename: 'notes.txt',
        contentType: 'text/plain',
      });

    expect(res.status).toBe(401);
  });
});
