import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { asyncHandler } from '@/middleware/errorHandler';
import { authMiddleware, AuthenticatedRequest } from '@/middleware/auth';
import { dailyExamLimitService } from '@/services/dailyExamLimitService';
import { getServiceStatus } from '@/services/geminiService';
import { getActiveMalwareScanEngine } from '@/config';
import { DistributedRateLimitStore, globalRateLimitStore } from '@/middleware/distributedRateLimit';
import { getThrottlingHealth } from '@/middleware/requestThrottling';
import { resolveClerkTrustPolicy } from '@/services/clerkAuthVerifier';
import { getClerkFailoverStatus } from '@/routes/exam';
import { logger } from '@/shared/utils/logger';

const router = Router();

const ALLOWED_CLIENT_AUTH_EVENTS = new Set([
  'clerk_init_timeout',
  'clerk_widget_timeout',
  'clerk_script_error',
  'clerk_token_error',
  'auth_state_change',
  'supabase_hydration_fallback',
]);

const clientAuthLogStore = new DistributedRateLimitStore({
  prefix: 'client-auth-log:',
  requireDistributed: false,
});
const clientAuthLogLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 25,
  standardHeaders: true,
  legacyHeaders: false,
  store: clientAuthLogStore,
});

function sanitizeClientLogText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
    .replace(/eyJ[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]*/g, '[JWT_REDACTED]')
    .replace(/\b(?:sk|pk)_(?:live|test)_[A-Za-z0-9_]+/g, '[KEY_REDACTED]')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[EMAIL_REDACTED]')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

/**
 * @route   GET /api/health
 * @desc    Minimal public liveness check
 * @access  Public
 */
router.get('/', asyncHandler(async (_req, res) => {
  res.json({
    status: 'healthy',
    timestamp: new Date().toISOString(),
  });
}));

/**
 * @route   GET /api/health/detailed
 * @desc    Protected operational diagnostics (admin-only, never exposes API key prefixes)
 * @access  Private (Admin)
 */
router.get('/detailed', authMiddleware, asyncHandler(async (req: AuthenticatedRequest, res) => {
  if (!dailyExamLimitService.isExemptUser(req.user)) {
    res.status(403).json({
      error: 'Access denied',
      message: 'You do not have permission to view detailed diagnostics.',
    });
    return;
  }

  try {
    const aiStatus = getServiceStatus();
    const failoverOutbox = await getClerkFailoverStatus();

    const healthData = {
      status: 'healthy',
      timestamp: new Date().toISOString(),
      uptime: Math.round(process.uptime()),
      memory: {
        usedMb: Math.round(process.memoryUsage().heapUsed / 1024 / 1024 * 100) / 100,
        totalMb: Math.round(process.memoryUsage().heapTotal / 1024 / 1024 * 100) / 100,
        rssMb: Math.round(process.memoryUsage().rss / 1024 / 1024 * 100) / 100,
      },
      services: {
        ai: {
          configured: aiStatus.configured,
          keyCount: aiStatus.keyCount,
        },
        failoverOutbox,
        security: {
          malwareScanEngine: getActiveMalwareScanEngine(),
          requireFullMalwareScan: process.env.REQUIRE_FULL_MALWARE_SCAN === 'true',
          rateLimit: globalRateLimitStore.getPosture(),
          throttling: getThrottlingHealth(),
          clerkIssuerConfigured: Boolean(resolveClerkTrustPolicy().expectedIssuer),
          clerkAudienceConfigured: Boolean(resolveClerkTrustPolicy().expectedAudience),
        },
      },
    };

    res.json(healthData);
  } catch (error: any) {
    logger.error('[health/detailed] Health check error', {
      message: error?.message,
      stack: error?.stack,
    });
    res.status(503).json({
      status: 'unhealthy',
      timestamp: new Date().toISOString(),
      error: 'Service unavailable',
      message: 'One or more services are not responding right now.',
    });
  }
}));

/**
 * @route   GET /api/health/ready
 * @desc    Readiness probe
 * @access  Public
 */
router.get('/ready', asyncHandler(async (_req, res) => {
  res.json({
    ready: true,
    timestamp: new Date().toISOString(),
  });
}));

/**
 * @route   GET /api/health/live
 * @desc    Liveness probe
 * @access  Public
 */
router.get('/live', asyncHandler(async (_req, res) => {
  res.json({
    alive: true,
    timestamp: new Date().toISOString(),
  });
}));

/**
 * @route   POST /api/health/client-auth-log
 * @desc    Receive sanitized, non-PII Clerk/auth client diagnostics for Render backend logs
 * @access  Public (rate-limited, strict event allowlist, automatic token/PII redaction)
 */
router.post(
  '/client-auth-log',
  clientAuthLogLimiter,
  asyncHandler(async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const rawEvent = typeof body.event === 'string' ? body.event.trim() : '';
    if (!ALLOWED_CLIENT_AUTH_EVENTS.has(rawEvent)) {
      res.status(400).json({ error: 'Invalid auth log event' });
      return;
    }

    const level = body.level === 'error' || body.level === 'warn' ? body.level : 'info';
    const message = sanitizeClientLogText(body.message, 240);
    const code = sanitizeClientLogText(body.code, 64);
    const host = sanitizeClientLogText(body.host, 100);
    const clientPath = sanitizeClientLogText(body.path, 120);
    const userAgent = sanitizeClientLogText(req.headers['user-agent'], 140);

    const logPayload = {
      event: rawEvent,
      ...(code ? { code } : {}),
      ...(message ? { message } : {}),
      ...(host ? { host } : {}),
      ...(clientPath ? { path: clientPath } : {}),
      ...(userAgent ? { userAgent } : {}),
      ip: req.ip,
    };

    if (level === 'error') {
      logger.error('[ClientAuthLog]', logPayload);
    } else if (level === 'warn') {
      logger.warn('[ClientAuthLog]', logPayload);
    } else {
      logger.info('[ClientAuthLog]', logPayload);
    }

    res.status(204).send();
  })
);

export default router;