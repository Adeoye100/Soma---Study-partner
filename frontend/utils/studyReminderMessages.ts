export type ReminderTimeBucket = 'morning' | 'afternoon' | 'evening' | 'night';

export interface ReminderCopy {
  heading: string;
  body: string;
  ctaLabel: string;
}

const REMINDER_MESSAGES: Record<ReminderTimeBucket, ReminderCopy[]> = {
  morning: [
    {
      heading: 'Morning check-in',
      body: 'Ten quiet minutes with your notes now beats a two-hour cram tonight.',
      ctaLabel: 'Start a quick exam',
    },
    {
      heading: 'Your morning study slot is open',
      body: 'Pick one topic that felt shaky yesterday and run a short quiz while your head is clear.',
      ctaLabel: 'Practice now',
    },
    {
      heading: 'A steady start',
      body: 'Open your notes and try five honest questions before the day gets busy.',
      ctaLabel: 'Open Exam Studio',
    },
  ],
  afternoon: [
    {
      heading: 'Midday check-in',
      body: 'If your focus is drifting, a short timed quiz pulls your mind back.',
      ctaLabel: 'Run a timed check',
    },
    {
      heading: 'Halfway through the day',
      body: 'Test what you remember before reading another page of slides.',
      ctaLabel: 'Test my recall',
    },
    {
      heading: 'Fifteen minutes for yourself',
      body: 'One focused practice run beats rereading highlighted notes all afternoon.',
      ctaLabel: 'Start practicing',
    },
  ],
  evening: [
    {
      heading: 'You made it through the day',
      body: 'Run one calm practice exam before closing your laptop so today\'s reading sticks.',
      ctaLabel: 'Start evening exam',
    },
    {
      heading: 'Evening recall check',
      body: 'Ten quick questions now help you hold onto what you studied earlier.',
      ctaLabel: 'Try ten questions',
    },
    {
      heading: 'Wrap up on solid ground',
      body: 'Seeing what you know feels better than worrying about exam week.',
      ctaLabel: 'Begin quick test',
    },
  ],
  night: [
    {
      heading: 'Late session check-in',
      body: 'Run one short quiz, review what you missed, then get real sleep.',
      ctaLabel: 'Take a short quiz',
    },
    {
      heading: 'One clean pass before bed',
      body: 'Give yourself one calm practice run and put the books away. Rest helps memory stick.',
      ctaLabel: 'Start short pass',
    },
    {
      heading: 'Quiet hours for recall',
      body: 'Try a brief test on one chapter while things are quiet, then call it a night.',
      ctaLabel: 'Open quick exam',
    },
  ],
};

export function getTimeBucketFromHHMM(hhmm: string): ReminderTimeBucket {
  const hour = parseInt((hhmm || '19:00').split(':')[0] || '19', 10);
  if (Number.isNaN(hour)) return 'evening';
  if (hour >= 5 && hour < 12) return 'morning';
  if (hour >= 12 && hour < 17) return 'afternoon';
  if (hour >= 17 && hour < 21) return 'evening';
  return 'night';
}

export function formatReminderTimeLabel(hhmm: string): string {
  const [hRaw, mRaw] = (hhmm || '19:00').split(':');
  const hour = parseInt(hRaw || '19', 10);
  const minute = parseInt(mRaw || '0', 10);
  if (Number.isNaN(hour) || Number.isNaN(minute)) return hhmm;
  const suffix = hour >= 12 ? 'PM' : 'AM';
  const twelveHour = hour % 12 === 0 ? 12 : hour % 12;
  return `${twelveHour}:${String(minute).padStart(2, '0')} ${suffix}`;
}

/**
 * Selects a warm, non-repetitive daily reminder message based on the chosen
 * time of day and calendar day index.
 */
export function getDailyReminderMessage(
  reminderTime: string,
  firstName?: string,
  date: Date = new Date()
): ReminderCopy {
  const bucket = getTimeBucketFromHHMM(reminderTime);
  const pool = REMINDER_MESSAGES[bucket];
  const dayOfYear = Math.floor(
    (date.getTime() - new Date(date.getFullYear(), 0, 0).getTime()) / (24 * 60 * 60 * 1000)
  );
  const selected = pool[Math.abs(dayOfYear) % pool.length];
  const cleanName = (firstName || '').trim().split(/\s+/)[0];

  if (cleanName && cleanName.length >= 2 && cleanName.length <= 24) {
    return {
      ...selected,
      heading: `${cleanName}, ${selected.heading.charAt(0).toLowerCase()}${selected.heading.slice(1)}`,
    };
  }
  return selected;
}

export function getOnboardingIntroCopy(firstName?: string): { title: string; subtitle: string } {
  const cleanName = (firstName || '').trim().split(/\s+/)[0];
  return {
    title: cleanName
      ? `Welcome in, ${cleanName}. When do you study best?`
      : 'Welcome in. When do you study best?',
    subtitle: 'Pick a daily time to test yourself. Change or pause it anytime.',
  };
}
