/**
 * Canonical logger for the Soma backend.
 *
 * This is the ONLY logger module in the backend. Do not import winston directly;
 * import from here so all log lines carry the service label, file transport,
 * and consistent format.
 *
 * Usage:
 *   import { logger } from '@/shared/utils/logger';
 *   logger.info('message', { context });
 *
 *   Or for a sub-system label:
 *   import { createServiceLogger } from '@/shared/utils/logger';
 *   const log = createServiceLogger('automation');
 */
import winston from 'winston';

const fileTransportOpts = {
  dirname: 'logs',
  maxsize: 10 * 1024 * 1024, // 10 MB
  maxFiles: 5,
};

const consoleFormat = winston.format.combine(
  winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
  winston.format.errors({ stack: true }),
  winston.format.colorize(),
  winston.format.printf((info) => {
    const { timestamp, level, message, service, stack, ...meta } = info;
    const svc = service ? `[${service}] ` : '';
    const metaKeys = Object.keys(meta);
    const metaStr = metaKeys.length > 0 ? ` ${JSON.stringify(meta)}` : '';
    const stackStr = stack ? `\n${stack}` : '';
    return `${timestamp} ${level}: ${svc}${message}${metaStr}${stackStr}`;
  })
);

export const createServiceLogger = (serviceName: string): winston.Logger => {
  const transports: winston.transport[] = [
    new winston.transports.File({
      ...fileTransportOpts,
      filename: `${serviceName}.log`,
    }),
    new winston.transports.File({
      ...fileTransportOpts,
      filename: `${serviceName}-error.log`,
      level: 'error',
    }),
  ];

  // Always print real logs and full error details to server console output
  // unless explicitly disabled via LOG_CONSOLE=false.
  if (process.env.LOG_CONSOLE !== 'false') {
    transports.push(
      new winston.transports.Console({
        format: consoleFormat,
        stderrLevels: ['error'],
      })
    );
  }

  return winston.createLogger({
    level: process.env.LOG_LEVEL || 'info',
    format: winston.format.combine(
      winston.format.timestamp(),
      winston.format.errors({ stack: true }),
      winston.format.json()
    ),
    defaultMeta: { service: serviceName },
    transports,
  });
};

/** Root logger — use this in routes, middleware, and services. */
export const logger = createServiceLogger('soma-backend');

// Guard: Attach console transport to root winston container so any direct
// winston.log / winston.info calls never trigger "Attempt to write logs with no transports"
try {
  winston.add(
    new winston.transports.Console({
      format: winston.format.combine(
        winston.format.colorize(),
        winston.format.simple()
      ),
      level: process.env.LOG_LEVEL || 'info',
    })
  );
} catch {
  // Ignore if already initialized
}

export default logger;
