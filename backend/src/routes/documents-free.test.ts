import crypto from 'crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import JSZip from 'jszip';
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
import { materialReplicaService } from '@/services/materialReplicaService';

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

  it('accepts a valid DOCX upload and extracts text via mammoth/XML pipeline', async () => {
    const clerkJwt = jwt.sign(
      { sub: 'user_clerk_docx_01', email: 'learner@somma.app', sid: 'sess_docx_1' },
      privateKey,
      { algorithm: 'RS256', expiresIn: '5m', keyid: 'test_kid_1' }
    );

    const zip = new JSZip();
    zip.file(
      '[Content_Types].xml',
      '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'
    );
    zip.file(
      '_rels/.rels',
      '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'
    );
    zip.file(
      'word/document.xml',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Operating Systems Lecture: Virtual memory separates logical addresses from physical RAM frames using page tables.</w:t></w:r></w:p></w:body></w:document>'
    );
    const docxBuffer = await zip.generateAsync({ type: 'nodebuffer' });

    const res = await request(app)
      .post('/api/documents/extract-text')
      .set('Authorization', `Bearer ${clerkJwt}`)
      .attach('file', docxBuffer, {
        filename: 'OS_Lecture_Notes.docx',
        contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.extractedText).toContain('Virtual memory separates logical addresses');
  });

  it('accepts a PDF with leading whitespace/BOM before %PDF- and UTF-8 BOM .txt files', async () => {
    const clerkJwt = jwt.sign(
      { sub: 'user_clerk_bom_01', email: 'learner@somma.app', sid: 'sess_bom_1' },
      privateKey,
      { algorithm: 'RS256', expiresIn: '5m', keyid: 'test_kid_1' }
    );

    const pdfWithLeadingSpace = Buffer.concat([
      Buffer.from('  \n'),
      buildMinimalPdfBuffer('Database normalization removes redundant dependencies across relational tables in BCNF.'),
    ]);

    const pdfRes = await request(app)
      .post('/api/documents/extract-text')
      .set('Authorization', `Bearer ${clerkJwt}`)
      .attach('file', pdfWithLeadingSpace, {
        filename: 'Normalization.pdf',
        contentType: 'application/pdf',
      });

    expect(pdfRes.status).toBe(200);
    expect(pdfRes.body.extractedText).toContain('Database normalization');

    const txtWithBom = Buffer.concat([
      Buffer.from([0xEF, 0xBB, 0xBF]),
      Buffer.from('Thermodynamics first law: energy cannot be created or destroyed.'),
    ]);

    const txtRes = await request(app)
      .post('/api/documents/extract-text')
      .set('Authorization', `Bearer ${clerkJwt}`)
      .attach('file', txtWithBom, {
        filename: 'physics.txt',
        contentType: 'text/plain',
      });

    expect(txtRes.status).toBe(200);
    expect(txtRes.body.extractedText).toContain('Thermodynamics first law');
  });

  it('returns HTTP 400 with clear guidance when a paused .pptx file is uploaded', async () => {
    const clerkJwt = jwt.sign(
      { sub: 'user_clerk_pptx_01', email: 'learner@somma.app', sid: 'sess_pptx_1' },
      privateKey,
      { algorithm: 'RS256', expiresIn: '5m', keyid: 'test_kid_1' }
    );

    const res = await request(app)
      .post('/api/documents/extract-text')
      .set('Authorization', `Bearer ${clerkJwt}`)
      .attach('file', Buffer.from('PK\x03\x04dummy'), {
        filename: 'slides.pptx',
        contentType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/temporarily paused/i);
  });

  it('stores a compressed replica on upload and round-trips it with owner isolation', async () => {
    materialReplicaService.resetForTesting();
    const ownerJwt = jwt.sign(
      { sub: 'user_replica_owner', email: 'owner@somma.app', sid: 'sess_rep_1' },
      privateKey,
      { algorithm: 'RS256', expiresIn: '5m', keyid: 'test_kid_1' }
    );
    const otherJwt = jwt.sign(
      { sub: 'user_replica_other', email: 'other@somma.app', sid: 'sess_rep_2' },
      privateKey,
      { algorithm: 'RS256', expiresIn: '5m', keyid: 'test_kid_1' }
    );

    const largeNotes = Array.from({ length: 80 }, (_, idx) => (
      `Section ${idx + 1}: ACID database transactions guarantee atomicity, consistency, isolation, and durability.`
    )).join('\n');

    const uploadRes = await request(app)
      .post('/api/documents/extract-text')
      .set('Authorization', `Bearer ${ownerJwt}`)
      .attach('file', Buffer.from(largeNotes, 'utf8'), {
        filename: 'acid_notes.txt',
        contentType: 'text/plain',
      });

    expect(uploadRes.status).toBe(200);
    expect(uploadRes.body.data.replica).toBeDefined();
    expect(uploadRes.body.data.replica.compressedBytes).toBeGreaterThan(0);
    expect(uploadRes.body.data.replica.compressedBytes).toBeLessThan(uploadRes.body.data.replica.uncompressedBytes);

    const replicaId = uploadRes.body.data.replica.id;

    const listRes = await request(app)
      .get('/api/documents/replicas')
      .set('Authorization', `Bearer ${ownerJwt}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.replicas).toHaveLength(1);
    expect(listRes.body.replicas[0].id).toBe(replicaId);

    const getRes = await request(app)
      .get(`/api/documents/replicas/${replicaId}`)
      .set('Authorization', `Bearer ${ownerJwt}`);
    expect(getRes.status).toBe(200);
    expect(getRes.body.replica.extractedText).toBe(uploadRes.body.extractedText);
    expect(getRes.body.replica.extractedText).toContain('Section 1: ACID database transactions');
    expect(getRes.body.replica.extractedText).toContain('Section 80: ACID database transactions');

    const otherGetRes = await request(app)
      .get(`/api/documents/replicas/${replicaId}`)
      .set('Authorization', `Bearer ${otherJwt}`);
    expect(otherGetRes.status).toBe(404);

    const deleteRes = await request(app)
      .delete(`/api/documents/replicas/${replicaId}`)
      .set('Authorization', `Bearer ${ownerJwt}`);
    expect(deleteRes.status).toBe(200);
    expect(deleteRes.body.deleted).toBe(true);
  });

  it('enforces a 50 MB file size cap for regular users and allows up to 100 MB for admin accounts', async () => {
    const regularJwt = jwt.sign(
      { sub: 'user_size_regular', email: 'regular.user@somma.app', sid: 'sess_size_1' },
      privateKey,
      { algorithm: 'RS256', expiresIn: '5m', keyid: 'test_kid_1' }
    );
    const adminJwt = jwt.sign(
      { sub: 'user_size_admin', email: 'adeoyeopeyemi951@gmail.com', sid: 'sess_size_2' },
      privateKey,
      { algorithm: 'RS256', expiresIn: '5m', keyid: 'test_kid_1' }
    );

    const fiftyOneMb = Buffer.alloc(51 * 1024 * 1024, 'A');

    const regularRes = await request(app)
      .post('/api/documents/extract-text')
      .set('Authorization', `Bearer ${regularJwt}`)
      .attach('file', fiftyOneMb, {
        filename: 'huge_notes.txt',
        contentType: 'text/plain',
      });

    expect(regularRes.status).toBe(400);
    expect(regularRes.body.code).toBe('FILE_TOO_LARGE');
    expect(regularRes.body.error).toMatch(/50 MB/i);

    const adminRes = await request(app)
      .post('/api/documents/extract-text')
      .set('Authorization', `Bearer ${adminJwt}`)
      .attach('file', fiftyOneMb, {
        filename: 'admin_huge_notes.txt',
        contentType: 'text/plain',
      });

    expect(adminRes.status).toBe(200);
    expect(adminRes.body.success).toBe(true);
  }, 20000);
});
