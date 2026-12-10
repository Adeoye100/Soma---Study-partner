import { apiUrl } from '../utils/apiBase';

export interface StudyReminderPreferences {
  enabled: boolean;
  reminderTime: string; // HH:MM (24-hour)
  timezone: string;
  daysOfWeek: number[]; // 0 (Sun) .. 6 (Sat)
  emailEnabled: boolean;
  onboardingCompleted: boolean;
  updatedAt?: string;
}

const STORAGE_PREFIX = 'soma_study_reminder';
const DISMISS_PREFIX = 'soma_study_reminder_dismissed';

export function getReminderStorageKey(userId: string): string {
  return `${STORAGE_PREFIX}::${userId}`;
}

export function getDismissStorageKey(userId: string): string {
  return `${DISMISS_PREFIX}::${userId}`;
}

export function getDefaultTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export function getTodayLocalDateKey(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function readCachedStudyReminder(userId: string): StudyReminderPreferences | null {
  if (!userId) return null;
  try {
    const raw = localStorage.getItem(getReminderStorageKey(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      enabled: Boolean(parsed.enabled),
      reminderTime: typeof parsed.reminderTime === 'string' ? parsed.reminderTime : '19:00',
      timezone: typeof parsed.timezone === 'string' ? parsed.timezone : getDefaultTimezone(),
      daysOfWeek: Array.isArray(parsed.daysOfWeek) ? parsed.daysOfWeek : [0, 1, 2, 3, 4, 5, 6],
      emailEnabled: Boolean(parsed.emailEnabled),
      onboardingCompleted: Boolean(parsed.onboardingCompleted),
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : undefined,
    };
  } catch {
    return null;
  }
}

export function writeCachedStudyReminder(userId: string, prefs: StudyReminderPreferences): void {
  if (!userId) return;
  try {
    localStorage.setItem(getReminderStorageKey(userId), JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors
  }
}

export function wasReminderDismissedToday(userId: string, now: Date = new Date()): boolean {
  if (!userId) return false;
  try {
    return localStorage.getItem(getDismissStorageKey(userId)) === getTodayLocalDateKey(now);
  } catch {
    return false;
  }
}

export function markReminderDismissedToday(userId: string, now: Date = new Date()): void {
  if (!userId) return;
  try {
    localStorage.setItem(getDismissStorageKey(userId), getTodayLocalDateKey(now));
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Checks whether the user's scheduled daily reminder time has arrived today
 * (within today's window once reminderTime is reached and not yet dismissed).
 */
export function isStudyReminderDueNow(
  prefs: StudyReminderPreferences | null,
  userId: string,
  now: Date = new Date()
): boolean {
  if (!prefs || !prefs.enabled || !prefs.onboardingCompleted) return false;
  if (wasReminderDismissedToday(userId, now)) return false;

  const dayOfWeek = now.getDay();
  if (Array.isArray(prefs.daysOfWeek) && prefs.daysOfWeek.length > 0 && !prefs.daysOfWeek.includes(dayOfWeek)) {
    return false;
  }

  const [hStr, mStr] = (prefs.reminderTime || '19:00').split(':');
  const targetHour = parseInt(hStr || '19', 10);
  const targetMinute = parseInt(mStr || '0', 10);
  if (Number.isNaN(targetHour) || Number.isNaN(targetMinute)) return false;

  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const targetMinutes = targetHour * 60 + targetMinute;

  // Show from the scheduled minute onward for up to 3 hours so the student sees it cleanly
  return nowMinutes >= targetMinutes && nowMinutes <= targetMinutes + 180;
}

export async function fetchStudyReminder(
  userId: string,
  authToken?: string | null
): Promise<StudyReminderPreferences | null> {
  const cached = readCachedStudyReminder(userId);
  if (!authToken) {
    return cached;
  }

  try {
    const response = await fetch(apiUrl('/api/user/study-reminder'), {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${authToken}`,
        Accept: 'application/json',
      },
    });
    if (!response.ok) {
      return cached;
    }
    const data = await response.json();
    if (data?.reminder) {
      const normalized: StudyReminderPreferences = {
        enabled: Boolean(data.reminder.enabled),
        reminderTime: data.reminder.reminderTime || '19:00',
        timezone: data.reminder.timezone || getDefaultTimezone(),
        daysOfWeek: Array.isArray(data.reminder.daysOfWeek) ? data.reminder.daysOfWeek : [0, 1, 2, 3, 4, 5, 6],
        emailEnabled: Boolean(data.reminder.emailEnabled),
        onboardingCompleted: Boolean(data.reminder.onboardingCompleted),
        updatedAt: data.reminder.updatedAt,
      };
      writeCachedStudyReminder(userId, normalized);
      return normalized;
    }
    return cached;
  } catch {
    return cached;
  }
}

export async function saveStudyReminder(
  userId: string,
  prefs: StudyReminderPreferences,
  authToken?: string | null
): Promise<StudyReminderPreferences> {
  const nextPrefs: StudyReminderPreferences = {
    ...prefs,
    timezone: prefs.timezone || getDefaultTimezone(),
    onboardingCompleted: true,
    updatedAt: new Date().toISOString(),
  };

  writeCachedStudyReminder(userId, nextPrefs);

  if (!authToken) {
    return nextPrefs;
  }

  try {
    const response = await fetch(apiUrl('/api/user/study-reminder'), {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${authToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(nextPrefs),
    });
    if (response.ok) {
      const data = await response.json();
      if (data?.reminder) {
        const persisted: StudyReminderPreferences = {
          enabled: Boolean(data.reminder.enabled),
          reminderTime: data.reminder.reminderTime || nextPrefs.reminderTime,
          timezone: data.reminder.timezone || nextPrefs.timezone,
          daysOfWeek: Array.isArray(data.reminder.daysOfWeek) ? data.reminder.daysOfWeek : nextPrefs.daysOfWeek,
          emailEnabled: Boolean(data.reminder.emailEnabled),
          onboardingCompleted: true,
          updatedAt: data.reminder.updatedAt || nextPrefs.updatedAt,
        };
        writeCachedStudyReminder(userId, persisted);
        return persisted;
      }
    }
  } catch {
    // Keep local cache cleanly even if offline
  }

  return nextPrefs;
}
