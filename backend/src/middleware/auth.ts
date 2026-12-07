import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { config } from '@/config';
import { authService } from '@/services/authService';
import { logger } from '@/shared/utils/logger';

export interface AuthenticatedRequest extends Request {
  user?: {
    id: string;
    email: string;
    role: string;
    iat?: number;
    exp?: number;
  };
}

interface JwtPayload {
  id: string;
  email: string;
  role: string;
  iat: number;
  exp: number;
}

/**
 * JWT Authentication Middleware
 * Validates JWT tokens and attaches user information to the request object
 */
export const authMiddleware = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    // Get token from header
    const authHeader = req.headers.authorization;
    
    if (!authHeader) {
      logger.warn('[authMiddleware] Missing Authorization header', {
        method: req.method,
        path: req.originalUrl || req.path,
        ip: req.ip,
      });
      res.status(401).json({
        error: 'Sign in required',
        message: 'Please sign in to continue.'
      });
      return;
    }

    // Check if token starts with 'Bearer '
    const token = authHeader.startsWith('Bearer ')
      ? authHeader.slice(7, authHeader.length)
      : authHeader;

    if (!token) {
      logger.warn('[authMiddleware] Empty bearer token', {
        method: req.method,
        path: req.originalUrl || req.path,
        ip: req.ip,
      });
      res.status(401).json({
        error: 'Sign in required',
        message: 'Please sign in again to continue.'
      });
      return;
    }

    // Verify token using Supabase service
    const user = await authService.verifyToken(token);

    // Attach user information to request
    req.user = {
      id: user.id,
      email: user.email,
      role: user.role ?? 'student',
    };

    // Add request ID for tracking
    req.headers['x-user-id'] = user.id;

    next();
  } catch (error: any) {
    logger.warn('[authMiddleware] Token verification failed', {
      method: req.method,
      path: req.originalUrl || req.path,
      ip: req.ip,
      errorName: error?.name,
      errorMessage: error?.message,
      stack: error?.stack,
    });
    if (error.name === 'TokenExpiredError' || error.message?.includes('expired')) {
      res.status(401).json({
        error: 'Session expired',
        message: 'Your session has expired. Please sign in again.',
        code: 'TOKEN_EXPIRED'
      });
      return;
    }

    res.status(401).json({
      error: 'Session expired',
      message: 'Your session is no longer valid. Please sign in again.',
      code: 'INVALID_TOKEN'
    });
  }
};

/**
 * Optional Authentication Middleware
 * Attaches user info if token is present, but doesn't require it
 */
export const optionalAuthMiddleware = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const authHeader = req.headers.authorization;
    
    if (!authHeader) {
      return next();
    }

    const token = authHeader.startsWith('Bearer ')
      ? authHeader.slice(7, authHeader.length)
      : authHeader;

    if (!token) {
      return next();
    }

    const user = await authService.verifyToken(token);

    req.user = {
      id: user.id,
      email: user.email,
      role: user.role ?? 'student',
    };

    req.headers['x-user-id'] = user.id;
    next();
  } catch (error) {
    // If token is invalid, just continue without user info
    next();
  }
};

/**
 * Role-based Authorization Middleware
 * Requires user to have specific role(s)
 */
export const requireRole = (...allowedRoles: string[]) => {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      logger.warn('[requireRole] Unauthenticated access attempt', {
        method: req.method,
        path: req.originalUrl || req.path,
      });
      res.status(401).json({
        error: 'Sign in required',
        message: 'Please sign in to continue.'
      });
      return;
    }

    if (!allowedRoles.includes(req.user.role)) {
      logger.warn('[requireRole] Role check failed', {
        userId: req.user.id,
        userRole: req.user.role,
        allowedRoles,
        path: req.originalUrl || req.path,
      });
      res.status(403).json({
        error: 'Access denied',
        message: 'You do not have permission to open this page.'
      });
      return;
    }

    next();
  };
};


/**
 * Educator Authorization Middleware
 */
export const requireEducator = requireRole('educator');

export default {
  authMiddleware,
  optionalAuthMiddleware,
  requireRole,
  requireEducator
};