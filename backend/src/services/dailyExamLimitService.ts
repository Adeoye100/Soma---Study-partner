import fs from 'fs';
import path from 'path';
import { logger } from '@/shared/utils/logger';

export interface DailyExamQuotaStatus {
  limit: number | null; // null indicates unlimited
  used: number;
  remaining: number | null; // null indicates unlimited
  isUnlimited: boolean;
  date: string; // YYYY-MM-DD (UTC)
  resetsAt: string; // ISO timestamp for next midnight UTC
}

export interface DailyExamQuotaCheck {
  allowed: boolean;
  status: DailyExamQuotaStatus;
}

const DEFAULT_DAILY_EXAM_LIMIT = 3;

// Admin & designated testing accounts exempt from the daily 3-exam cap
const BUILTIN_EXEMPT_EMAILS = [
  'adeoyeopeyemi951@gmail.com',
  'adeptswe@gmail.com',
];

interface PersistedUsage {
  date: string;
  counts: Record<string, number>;
}

function getUtcDateKey(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

function getNextUtcMidnightIso(now = new Date()): string {
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0, 0));
  return next.toISOString();
}

export class DailyExamLimitService {
  private readonly dailyLimit: number;
  private readonly exemptEmails: Set<string>;
  private readonly storageFilePath: string;
  private readonly persistToDisk: boolean;
  private currentDate: string;
  private counts = new Map<string, number>();

  constructor(options?: {
    dailyLimit?: number;
    exemptEmails?: string[];
    storageFilePath?: string;
    persistToDisk?: boolean;
  }) {
    const envLimit = process.env.DAILY_EXAM_LIMIT ? parseInt(process.env.DAILY_EXAM_LIMIT, 10) : NaN;
    this.dailyLimit =
      options?.dailyLimit ?? (Number.isFinite(envLimit) && envLimit > 0 ? envLimit : DEFAULT_DAILY_EXAM_LIMIT);

    const envExempt = (process.env.UNLIMITED_EXAM_EMAILS || '')
      .split(',')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean);

    const allExempt = [...BUILTIN_EXEMPT_EMAILS, ...envExempt, ...(options?.exemptEmails || [])]
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean);

    this.exemptEmails = new Set(allExempt);
    this.storageFilePath =
      options?.storageFilePath || path.resolve(process.cwd(), 'logs', 'daily-exam-usage.json');
    this.persistToDisk = options?.persistToDisk ?? process.env.NODE_ENV !== 'test';
    this.currentDate = getUtcDateKey();

    if (this.persistToDisk) {
      this.loadFromDisk();
    }
  }

  private rollDateIfNeeded(now = new Date()): void {
    const today = getUtcDateKey(now);
    if (today !== this.currentDate) {
      this.currentDate = today;
      this.counts.clear();
      if (this.persistToDisk) {
        this.saveToDisk();
      }
    }
  }

  private loadFromDisk(): void {
    try {
      if (!fs.existsSync(this.storageFilePath)) return;
      const raw = fs.readFileSync(this.storageFilePath, 'utf-8');
      const parsed = JSON.parse(raw) as PersistedUsage;
      if (parsed && parsed.date === this.currentDate && parsed.counts && typeof parsed.counts === 'object') {
        this.counts.clear();
        for (const [key, val] of Object.entries(parsed.counts)) {
          if (typeof val === 'number' && val > 0) {
            this.counts.set(key, val);
          }
        }
      }
    } catch (err: any) {
      logger.warn('[DailyExamLimit] Could not load persisted usage:', { error: err?.message });
    }
  }

  private saveToDisk(): void {
    try {
      const dir = path.dirname(this.storageFilePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const payload: PersistedUsage = {
        date: this.currentDate,
        counts: Object.fromEntries(this.counts.entries()),
      };
      fs.writeFileSync(this.storageFilePath, JSON.stringify(payload, null, 2), 'utf-8');
    } catch (err: any) {
      logger.warn('[DailyExamLimit] Could not persist usage:', { error: err?.message });
    }
  }

  private normalizeIdentityKey(userId: string, email?: string): string {
    const cleanEmail = email?.trim().toLowerCase();
    if (cleanEmail && !cleanEmail.endsWith('@clerk.local')) {
      return `email:${cleanEmail}`;
    }
    return `uid:${userId}`;
  }

  isExemptEmail(email?: string): boolean {
    if (!email) return false;
    return this.exemptEmails.has(email.trim().toLowerCase());
  }

  getQuotaStatus(userId: string, email?: string, now = new Date()): DailyExamQuotaStatus {
    this.rollDateIfNeeded(now);
    const key = this.normalizeIdentityKey(userId, email);
    const used = this.counts.get(key) ?? 0;
    const isUnlimited = this.isExemptEmail(email);

    return {
      limit: isUnlimited ? null : this.dailyLimit,
      used,
      remaining: isUnlimited ? null : Math.max(0, this.dailyLimit - used),
      isUnlimited,
      date: this.currentDate,
      resetsAt: getNextUtcMidnightIso(now),
    };
  }

  checkQuota(userId: string, email?: string, now = new Date()): DailyExamQuotaCheck {
    const status = this.getQuotaStatus(userId, email, now);
    if (status.isUnlimited) {
      return { allowed: true, status };
    }
    return {
      allowed: status.used < this.dailyLimit,
      status,
    };
  }

  recordExamGenerated(userId: string, email?: string, now = new Date()): DailyExamQuotaStatus {
    this.rollDateIfNeeded(now);
    const key = this.normalizeIdentityKey(userId, email);
    this.counts.set(key, (this.counts.get(key) ?? 0) + 1);
    if (this.persistToDisk) {
      this.saveToDisk();
    }
    return this.getQuotaStatus(userId, email, now);
  }

  resetForTesting(): void {
    this.currentDate = getUtcDateKey();
    this.counts.clear();
  }
}

export const dailyExamLimitService = new DailyExamLimitService();
export default dailyExamLimitService;
