import { ExamResult } from '../types';
import { UploadedFileRecord } from '../components/dashboard/types';
import { getLocalIndexKey } from './browserMaterialStore';

export function toLocalDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function loadUploadedFiles(accountId?: string | null): UploadedFileRecord[] {
  try {
    const raw = localStorage.getItem(getLocalIndexKey(accountId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function computeActiveStreakFromDateMap(dailyCounts: Map<string, number>): number {
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const cursor = new Date(today);
  const todayKey = toLocalDateKey(cursor);
  if (!dailyCounts.has(todayKey)) {
    cursor.setDate(cursor.getDate() - 1);
    if (!dailyCounts.has(toLocalDateKey(cursor))) {
      return 0;
    }
  }

  let streak = 0;
  while (dailyCounts.has(toLocalDateKey(cursor))) {
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

/**
 * Computes the user's real active study streak from completed exam dates and
 * uploaded study materials.
 */
export function computeActiveStudyStreak(
  history: Pick<ExamResult, 'date' | 'totalQuestions'>[],
  uploadedFiles: Pick<UploadedFileRecord, 'uploadedAt'>[] = loadUploadedFiles()
): number {
  const counts = new Map<string, number>();
  const bump = (isoDate: string | undefined, amount: number) => {
    if (!isoDate) return;
    const d = new Date(isoDate);
    if (Number.isNaN(d.getTime())) return;
    const key = toLocalDateKey(d);
    counts.set(key, (counts.get(key) || 0) + Math.max(1, amount));
  };

  for (const exam of history) {
    bump(exam.date, Math.max(1, exam.totalQuestions || 1));
  }
  for (const file of uploadedFiles) {
    bump(file.uploadedAt, 1);
  }

  return computeActiveStreakFromDateMap(counts);
}
