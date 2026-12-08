import { Router, Request, Response } from 'express';
import { query } from 'express-validator';
import { asyncHandler } from '@/middleware/errorHandler';
import { checkValidationResult } from '@/middleware/requestValidator';
import { LeaderboardService } from '@/services/leaderboardService';
import { logger } from '@/shared/utils/logger';

const router = Router();

/**
 * @route   GET /api/leaderboard
 * @desc    Get public leaderboard (anonymized public fields only)
 * @access  Public
 */
router.get('/',
  query('subject').optional().isString().isLength({ max: 100 }),
  query('period').optional().isIn(['weekly', 'monthly', 'alltime']).withMessage('Period must be weekly, monthly, or alltime.'),
  query('limit').optional().isInt({ min: 1, max: 100 }).withMessage('Limit must be between 1 and 100.'),
  checkValidationResult,
  asyncHandler(async (req: Request, res: Response) => {
    const subject = req.query.subject as string || undefined;
    const period = req.query.period as string || 'alltime';
    const limit = parseInt(req.query.limit as string) || 10;

    try {
      const entries = await LeaderboardService.getLeaderboard(subject, period, limit);

      res.json({
        message: 'Leaderboard retrieved successfully',
        leaderboard: entries,
        meta: { subject: subject || 'all', period, limit }
      });
    } catch (error: any) {
      logger.error('[leaderboard] Failed to load leaderboard', {
        subject,
        period,
        limit,
        message: error?.message,
        stack: error?.stack,
      });
      res.status(500).json({
        error: 'Could not load leaderboard',
        message: 'We could not load the leaderboard right now. Please try again.'
      });
    }
  })
);

export default router;
