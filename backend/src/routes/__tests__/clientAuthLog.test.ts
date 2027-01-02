import express from 'express';
import request from 'supertest';
import healthRouter from '@/routes/health';
import { logger } from '@/shared/utils/logger';

describe('POST /api/health/client-auth-log', () => {
  const app = express();
  app.use(express.json());
  app.use('/api/health', healthRouter);

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('rejects unknown events with 400', async () => {
    const res = await request(app)
      .post('/api/health/client-auth-log')
      .send({ event: 'arbitrary_log', level: 'error', message: 'nope' });
    expect(res.status).toBe(400);
  });

  it('logs allowed Clerk events to Render backend logger and redacts JWTs, keys, and emails', async () => {
    const errSpy = jest.spyOn(logger, 'error').mockImplementation((() => logger) as any);

    const res = await request(app)
      .post('/api/health/client-auth-log')
      .send({
        event: 'clerk_script_error',
        level: 'error',
        code: 'failed_to_load_clerk_js',
        host: 'www.sommastudy.com.ng',
        path: '/login',
        message:
          'Failed for student@example.com with Bearer secret123 key pk_live_abc123 token eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ1MSJ9.sig',
      });

    expect(res.status).toBe(204);
    expect(errSpy).toHaveBeenCalledTimes(1);
    const [, logged] = errSpy.mock.calls[0] as unknown as [string, Record<string, string>];
    expect(logged.event).toBe('clerk_script_error');
    expect(logged.code).toBe('failed_to_load_clerk_js');
    expect(logged.host).toBe('www.sommastudy.com.ng');
    expect(logged.message).toContain('[EMAIL_REDACTED]');
    expect(logged.message).toContain('Bearer [REDACTED]');
    expect(logged.message).toContain('[KEY_REDACTED]');
    expect(logged.message).toContain('[JWT_REDACTED]');
    expect(logged.message).not.toContain('student@example.com');
    expect(logged.message).not.toContain('pk_live_abc123');
    expect(logged.message).not.toContain('eyJhbGci');
  });
});
