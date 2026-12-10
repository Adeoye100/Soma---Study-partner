export type ReminderTimeBucket = 'morning' | 'afternoon' | 'evening' | 'night';

export interface ReminderCopy {
  heading: string;
  body: string;
  ctaLabel: string;
}

const REMINDER_MESSAGES: Record<ReminderTimeBucket, ReminderCopy[]> = {
  morning: [
    {
      heading: 'Quiet morning check-in',
      body: 'Before the day gets loud, ten quiet minutes with your notes can carry you further than a two-hour cram later.',
      ctaLabel: 'Start a quick exam',
    },
    {
      heading: 'Your morning study slot is open',
      body: 'Pick one topic that felt shaky yesterday and run a short quiz while your head is clear.',
      ctaLabel: 'Practice now',
    },
    {
      heading: 'A steady start beats a late rush',
      body: 'You do not need a perfect study session today, only an honest one. Open your notes and try five questions.',
      ctaLabel: 'Open Exam Studio',
    },
  ],
  afternoon: [
    {
      heading: 'Midday reset',
      body: 'If your focus has been drifting, a short timed exam is an easy way to pull your mind back to what matters.',
      ctaLabel: 'Run a timed check',
    },
    {
      heading: 'Halfway through the day',
      body: 'Your exam slot just opened. Test what you actually remember before you read another page of slides.',
      ctaLabel: 'Test my recall',
    },
    {
      heading: 'Fifteen minutes for yourself',
      body: 'One focused practice run beats staring at highlighted notes all afternoon. See what already sticks.',
      ctaLabel: 'Start practicing',
    },
  ],
  evening: [
    {
      heading: 'You made it through the day',
      body: 'Before you close your laptop, run one calm practice exam so what you read earlier stays with you overnight.',
      ctaLabel: 'Start evening exam',
    },
    {
      heading: 'Evening recall check',
      body: 'Even a ten-question check right now helps your memory hold onto today\'s material without feeling heavy.',
      ctaLabel: 'Try ten questions',
    },
    {
      heading: 'Wrap up on solid ground',
      body: 'Seeing what you already know feels much better than worrying about exam week. Take a quick test and call it done.',
      ctaLabel: 'Begin quick test',
    },
  ],
  night: [
    {
      heading: 'Late session check-in',
      body: 'Keep it light tonight: run one focused quiz, look over the answers you missed, then get real sleep.',
      ctaLabel: 'Take a short quiz',
    },
    {
      heading: 'One clean pass before bed',
      body: 'Still up studying? Give yourself one calm practice run and put the books away. Rest is part of remembering.',
      ctaLabel: 'Start short pass',
    },
    {
      heading: 'Quiet hours for honest recall',
      body: 'Run a brief test on a single chapter while everything is quiet, then let your mind rest on it.',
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
    subtitle:
      'Pick a daily time you actually feel like testing yourself. We will send a short, quiet nudge right when that window opens, and you can change or turn it off anytime.',
  };
}
