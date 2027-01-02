import net from 'net';
import JSZip from 'jszip';
import {
  FileSecurityValidator,
  createFileValidationConfig,
} from '@/services/file-processing/FileSecurityValidator';
import {
  assertSafeClamdHost,
  checkSha256Reputation,
  scanBufferWithClamd,
} from '@/services/file-processing/ClamdTcpScanner';
import { getActiveMalwareScanEngine } from '@/config';

function startMockClamdServer(responder: (receivedBytes: Buffer) => string): Promise<{
  server: net.Server;
  port: number;
  close: () => Promise<void>;
}> {
  return new Promise((resolve, reject) => {
    const server = net.createServer((socket) => {
      let raw = Buffer.alloc(0);
      socket.on('data', (chunk) => {
        raw = Buffer.concat([raw, chunk]);
        // Parse zINSTREAM\0 + [uint32BE len][bytes]... + [0x00000000]
        const cmdPrefix = Buffer.from('zINSTREAM\0', 'ascii');
        if (raw.length < cmdPrefix.length) return;
        let offset = cmdPrefix.length;
        const collected: Buffer[] = [];
        while (offset + 4 <= raw.length) {
          const len = raw.readUInt32BE(offset);
          offset += 4;
          if (len === 0) {
            const reply = responder(Buffer.concat(collected));
            socket.end(`${reply}\0`);
            return;
          }
          if (offset + len > raw.length) return; // Wait for more TCP bytes
          collected.push(raw.subarray(offset, offset + len));
          offset += len;
        }
      });
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as net.AddressInfo;
      resolve({
        server,
        port: addr.port,
        close: () => new Promise((res) => server.close(() => res())),
      });
    });
  });
}

describe('Zero-cost multi-layer antivirus (Hardened Heuristics + MalwareBazaar + ClamAV clamd TCP)', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('blocks PDF /EmbeddedFile, /XFA, image PHP/script polyglots, and Office macro/exe entries locally', async () => {
    const validator = new FileSecurityValidator(createFileValidationConfig(5 * 1024 * 1024, true));

    // 1. PDF with /EmbeddedFile payload
    const embeddedPdf = Buffer.from('%PDF-1.7\n1 0 obj << /Type /EmbeddedFile >> endobj\n%%EOF', 'utf8');
    const embeddedRes = await validator.validateBuffer(embeddedPdf, 'slides.pdf', 'u1');
    expect(embeddedRes.valid).toBe(false);
    expect(embeddedRes.error?.code).toBe('MALWARE_DETECTED');

    // 2. PNG image with trailing PHP polyglot payload
    const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const polyglotPng = Buffer.concat([pngHeader, Buffer.from('<?php system($_GET["c"]); ?>', 'utf8')]);
    const pngRes = await validator.validateBuffer(polyglotPng, 'note.png', 'u1');
    expect(pngRes.valid).toBe(false);
    expect(pngRes.error?.code).toBe('MALWARE_DETECTED');

    // 3. DOCX archive carrying embedded vbaProject.bin macro
    const zip = new JSZip();
    zip.file('word/document.xml', '<w:document/>');
    zip.file('word/vbaProject.bin', Buffer.from('macro-bytes'));
    const macroDocx = await zip.generateAsync({ type: 'nodebuffer' });
    const docxRes = await validator.validateBuffer(macroDocx, 'handout.docx', 'u1');
    expect(docxRes.valid).toBe(false);
    expect(docxRes.error?.code).toBe('MALWARE_DETECTED');
  });

  it('streams files over ClamAV clamd TCP zINSTREAM, passes clean files, blocks infected files, and fails closed when down', async () => {
    const mockClamd = await startMockClamdServer((payload) => {
      return payload.toString('utf8').includes('INFECTED_MARKER')
        ? 'stream: Win.Test.Somma-1 FOUND'
        : 'stream: OK';
    });

    try {
      const validator = new FileSecurityValidator(
        createFileValidationConfig(5 * 1024 * 1024, true, {
          clamdHost: '127.0.0.1',
          clamdPort: mockClamd.port,
        })
      );

      const cleanRes = await validator.validateBuffer(
        Buffer.from('Clean calculus lecture notes on limits and derivatives.', 'utf8'),
        'calculus.txt',
        'u1'
      );
      expect(cleanRes.valid).toBe(true);
      expect(cleanRes.metadata?.scanResult?.scanEngine).toBe('clamd-tcp');

      const infectedRes = await validator.validateBuffer(
        Buffer.from('Lecture notes containing INFECTED_MARKER payload.', 'utf8'),
        'bad.txt',
        'u1'
      );
      expect(infectedRes.valid).toBe(false);
      expect(infectedRes.error?.code).toBe('MALWARE_DETECTED');
      expect(infectedRes.error?.details?.threats).toEqual(['Win.Test.Somma-1']);
    } finally {
      await mockClamd.close();
    }

    // Fail closed when clamd host is unreachable
    const closedValidator = new FileSecurityValidator(
      createFileValidationConfig(5 * 1024 * 1024, true, {
        clamdHost: '127.0.0.1',
        clamdPort: 1,
      })
    );
    const downRes = await closedValidator.validateBuffer(
      Buffer.from('Benign notes', 'utf8'),
      'notes.txt',
      'u1'
    );
    expect(downRes.valid).toBe(false);
    expect(downRes.error?.code).toBe('MALWARE_DETECTED');
  });

  it('rejects cloud metadata hosts in assertSafeClamdHost', () => {
    expect(() => assertSafeClamdHost('169.254.169.254')).toThrow(/metadata/i);
    expect(() => assertSafeClamdHost('metadata.google.internal')).toThrow(/metadata/i);
    expect(assertSafeClamdHost('clamd.internal')).toBe('clamd.internal');
  });

  it('blocks known malware hashes via MalwareBazaar without uploading file contents and passes clean hashes', async () => {
    const sentRequests: Array<{ url: string; body: string }> = [];
    global.fetch = jest.fn(async (url: any, init?: any) => {
      const bodyStr = String(init?.body || '');
      sentRequests.push({ url: String(url), body: bodyStr });
      if (bodyStr.includes('known_bad_test')) {
        return { ok: true, json: async () => ({ query_status: 'hash_not_found' }) } as any;
      }
      return {
        ok: true,
        json: async () => ({
          query_status: 'ok',
          data: [{ signature: 'AgentTesla', file_name: 'invoice.pdf' }],
        }),
      } as any;
    }) as any;

    const maliciousBuf = Buffer.from('Super secret student note matching mock bad hash', 'utf8');
    const validator = new FileSecurityValidator(
      createFileValidationConfig(5 * 1024 * 1024, true, {
        malwareBazaarAuthKey: 'mb_free_test_key',
      })
    );

    const blocked = await validator.validateBuffer(maliciousBuf, 'notes.txt', 'u1');
    expect(blocked.valid).toBe(false);
    expect(blocked.error?.code).toBe('MALWARE_DETECTED');
    expect(blocked.error?.details?.threats).toEqual(['MalwareBazaar:AgentTesla']);
    // Ensure only SHA-256 hash was sent, NEVER raw file content
    expect(sentRequests[0].body).toContain('query=get_info');
    expect(sentRequests[0].body).not.toContain('Super secret');

    // Clean hash passes
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({ query_status: 'hash_not_found' }),
    })) as any;
    const clean = await checkSha256Reputation(Buffer.from('Clean note', 'utf8'), {
      authKey: 'mb_free_test_key',
      useCache: false,
    });
    expect(clean.checked).toBe(true);
    expect(clean.clean).toBe(true);
  });

  it('reports the active malware scan engine accurately from env vars', () => {
    expect(getActiveMalwareScanEngine({ CLAMD_HOST: 'clamd.example.com' })).toBe('clamd-tcp');
    expect(getActiveMalwareScanEngine({ MALWARE_SCAN_ENDPOINT: 'https://scan.example.com' })).toBe('cloud-endpoint');
    expect(getActiveMalwareScanEngine({ STRICT_CLAMAV_SCAN: 'true' })).toBe('clamav');
    expect(getActiveMalwareScanEngine({ MALWAREBAZAAR_AUTH_KEY: 'free-key' })).toBe('malwarebazaar+heuristics');
    expect(getActiveMalwareScanEngine({})).toBe('signature-heuristics');
  });

  it('rejects empty clamd responses cleanly', async () => {
    const emptyServer = net.createServer((socket) => {
      socket.on('error', () => {});
      socket.destroy();
    });
    await new Promise<void>((res) => emptyServer.listen(0, '127.0.0.1', () => res()));
    const port = (emptyServer.address() as net.AddressInfo).port;
    try {
      await expect(
        scanBufferWithClamd(Buffer.from('test'), { host: '127.0.0.1', port, timeoutMs: 2000 })
      ).rejects.toThrow();
    } finally {
      await new Promise<void>((res) => emptyServer.close(() => res()));
    }
  });
});
