import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { config } from '@/config';
import { logger } from '@/shared/utils/logger';

export interface StudyReminderPreferences {
  userId: string;
  enabled: boolean;
  reminderTime: string; // 24-hour HH:MM
  timezone: string;
  daysOfWeek: number[]; // 0 (Sun) .. 6 (Sat)
  emailEnabled: boolean;
  onboardingCompleted: boolean;
  lastRemindedOn?: string | null;
  updatedAt: string;
}

export interface UpsertStudyReminderInput {
  enabled: boolean;
  reminderTime: string;
  timezone: string;
  daysOfWeek: number[];
  emailEnabled?: boolean;
  onboardingCompleted?: boolean;
}

const DEFAULT_DAYS = [0, 1, 2, 3, 4, 5, 6];

function normalizeDays(days: unknown): number[] {
  if (!Array.isArray(days)) return [...DEFAULT_DAYS];
  const valid = Array.from(
    new Set(
      days
        .map((d) => Number(d))
        .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
    )
  ).sort((a, b) => a - b);
  return valid.length > 0 ? valid : [...DEFAULT_DAYS];
}

function normalizeTime(value: unknown): string {
  if (typeof value !== 'string') return '19:00';
  const trimmed = value.trim();
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(trimmed) ? trimmed : '19:00';
}

export class StudyReminderService {
  private readonly memoryStore = new Map<string, StudyReminderPreferences>();
  private dbClient: SupabaseClient | null = null;
  private readonly useRemoteDb: boolean;

  constructor(options?: { useRemoteDb?: boolean; dbClient?: SupabaseClient }) {
    const isTest = process.env.NODE_ENV === 'test';
    const serviceKey = config.supabaseServiceKey || config.supabaseAnonKey;
    this.useRemoteDb = options?.useRemoteDb ?? (!isTest && Boolean(config.supabaseUrl && serviceKey));
    if (options?.dbClient) {
      this.dbClient = options.dbClient;
    } else if (this.useRemoteDb && config.supabaseUrl && serviceKey) {
      this.dbClient = createClient(config.supabaseUrl, serviceKey, {
        auth: { autoRefreshToken: false, persistSession: false },
        global: { headers: { 'X-Client-Info': 'soma-study-reminders' } },
      });
    }
  }

  private mapRow(row: any): StudyReminderPreferences {
    return {
      userId: String(row.user_id),
      enabled: Boolean(row.enabled),
      reminderTime: normalizeTime(row.reminder_time),
      timezone: typeof row.timezone === 'string' && row.timezone.trim() ? row.timezone.trim() : 'UTC',
      daysOfWeek: normalizeDays(row.days_of_week),
      emailEnabled: Boolean(row.email_enabled),
      onboardingCompleted: Boolean(row.onboarding_completed),
      lastRemindedOn: row.last_reminded_on ?? null,
      updatedAt: row.updated_at || new Date().toISOString(),
    };
  }

  async getPreferences(userId: string): Promise<StudyReminderPreferences | null> {
    if (!userId) return null;

    if (this.useRemoteDb && this.dbClient) {
      try {
        const { data, error } = await this.dbClient
          .from('user_study_reminders')
          .select('*')
          .eq('user_id', userId)
          .single();

        if (error && error.code !== 'PGRST116') {
          throw error;
        }
        if (data) {
          return this.mapRow(data);
        }
        return null;
      } catch (err: any) {
        logger.warn('[StudyReminderService] Falling back to memory store on getPreferences', {
          userId,
          error: err?.message,
        });
      }
    }

    return this.memoryStore.get(userId) ?? null;
  }

  async upsertPreferences(
    userId: string,
    input: UpsertStudyReminderInput
  ): Promise<StudyReminderPreferences> {
    const now = new Date().toISOString();
    const record: StudyReminderPreferences = {
      userId,
      enabled: Boolean(input.enabled),
      reminderTime: normalizeTime(input.reminderTime),
      timezone: (input.timezone || 'UTC').trim().slice(0, 80) || 'UTC',
      daysOfWeek: normalizeDays(input.daysOfWeek),
      emailEnabled: Boolean(input.emailEnabled),
      onboardingCompleted: input.onboardingCompleted !== false,
      updatedAt: now,
    };

    if (this.useRemoteDb && this.dbClient) {
      try {
        const { data, error } = await this.dbClient
          .from('user_study_reminders')
          .upsert(
            {
              user_id: record.userId,
              enabled: record.enabled,
              reminder_time: record.reminderTime,
              timezone: record.timezone,
              days_of_week: record.daysOfWeek,
              email_enabled: record.emailEnabled,
              onboarding_completed: record.onboardingCompleted,
              updated_at: now,
            },
            { onConflict: 'user_id' }
          )
          .select('*')
          .single();

        if (error) throw error;
        return this.mapRow(data);
      } catch (err: any) {
        logger.warn('[StudyReminderService] Falling back to memory store on upsertPreferences', {
          userId,
          error: err?.message,
        });
      }
    }

    this.memoryStore.set(userId, record);
    return record;
  }
}

export const studyReminderService = new StudyReminderService();
