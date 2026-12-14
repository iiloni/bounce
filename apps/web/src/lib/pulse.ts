import {
  type CalendarDate,
  type Completion,
  compareNeedsBounce,
  daysBetween,
  type FixedCalendarSchedule,
  homeFreshness,
  PRIORITY_WEIGHT,
  type RelativeSchedule,
  type Reminder,
  type Tracker,
  type TrackerSchedule,
  type TrackerState,
  trackerState,
  weekdayOf,
} from '@bounce/shared';
import { engineReminder, reminderRing } from './reminderText';
import {
  elapsedPhrase,
  elapsedStatus,
  SCHEDULE_TYPE_TEXT,
  usageCountText,
  usagePhrase,
  usageStatus,
  usesText,
} from './trackerText';

/** What Pulse reads of trackers, and the words it says about them (docs/spec.md, Pulse). */

/**
 * How strongly a card in Needs Bounce stands out, from its severity times its priority weight:
 * the rank Needs Bounce is ordered by. Low-consequence drift stays calm.
 */
export type Emphasis = 'calm' | 'raised' | 'severe';

/** Where on the rank a card starts to stand out, and where it reads as severe. */
export const RAISED_RANK = 0.2;
export const SEVERE_RANK = 0.6;

export interface PulseCard {
  tracker: Tracker;
  state: TrackerState;
  emphasis: Emphasis;
}

export interface PulseSections {
  needsBounce: PulseCard[];
  comingUp: PulseCard[];
  fresh: PulseCard[];
  /** Home Freshness % (0 to 100), or null when no tracker counts. */
  freshness: number | null;
}

const none: Completion[] = [];

export function emphasisOf(
  tracker: Pick<Tracker, 'priority'>,
  state: Pick<TrackerState, 'severity'>,
): Emphasis {
  const rank = state.severity * PRIORITY_WEIGHT[tracker.priority];
  if (rank >= SEVERE_RANK) return 'severe';
  if (rank >= RAISED_RANK) return 'raised';
  return 'calm';
}

/** Uses left before a usage tracker is due. Infinity for the others. */
const usesLeft = ({ usage }: TrackerState) =>
  usage === null ? Number.POSITIVE_INFINITY : usage.every - usage.uses;

/**
 * Soonest due first, then by name, as Coming Up and Fresh are ordered. Usage trackers, which have
 * no date to compare, follow the others, fewest uses left first.
 */
function bySoonest(a: PulseCard, b: PulseCard) {
  const due = (a.state.dueOn ?? '9999') < (b.state.dueOn ?? '9999') ? -1 : 1;
  if (a.state.dueOn !== b.state.dueOn) return due;
  const left = usesLeft(a.state) - usesLeft(b.state);
  if (left) return left;
  const nameA = a.tracker.name.toLowerCase();
  const nameB = b.tracker.name.toLowerCase();
  if (nameA !== nameB) return nameA < nameB ? -1 : 1;
  return a.tracker.id < b.tracker.id ? -1 : 1;
}

/**
 * Each tracker that is not deleted, in its section and order, on the home's date `today`. A tracker
 * with no schedule is never due, so it is in no section and out of Home Freshness %: Pulse is the
 * radar of what comes due, and the catalog and Insights show the rest.
 */
export function pulseSections(
  trackers: readonly Tracker[],
  completions: ReadonlyMap<string, readonly Completion[]>,
  today: CalendarDate,
): PulseSections {
  const sections: PulseSections = { needsBounce: [], comingUp: [], fresh: [], freshness: null };
  for (const tracker of trackers) {
    if (tracker.deletedAt !== null) continue;
    const state = trackerState(tracker, completions.get(tracker.id) ?? none, today);
    if (state.phase === null) continue;
    sections[state.phase].push({ tracker, state, emphasis: emphasisOf(tracker, state) });
  }
  sections.needsBounce.sort(compareNeedsBounce);
  sections.comingUp.sort(bySoonest);
  sections.fresh.sort(bySoonest);
  sections.freshness = homeFreshness([
    ...sections.needsBounce,
    ...sections.comingUp,
    ...sections.fresh,
  ]);
  return sections;
}

/** A section of Pulse's cards. */
export type SectionName = 'needsBounce' | 'comingUp' | 'fresh';

/** Where a card was when it was bounced, which it keeps while its meter resets. */
export interface HeldPlace {
  section: SectionName;
  index: number;
}

const SECTION_NAMES: readonly SectionName[] = ['needsBounce', 'comingUp', 'fresh'];

/** Where a tracker's card is among the sections, if it is shown. */
export function placeOf(sections: PulseSections, trackerId: string): HeldPlace | null {
  for (const section of SECTION_NAMES) {
    const index = sections[section].findIndex((card) => card.tracker.id === trackerId);
    if (index !== -1) return { section, index };
  }
  return null;
}

/**
 * The sections with each held card back where it was bounced, showing its new state, so its
 * meter resets in place before the card moves on. Home Freshness % is left as it is.
 */
export function placeHeld(
  sections: PulseSections,
  held: ReadonlyMap<string, HeldPlace>,
): PulseSections {
  if (held.size === 0) return sections;
  const cards = new Map<string, PulseCard>();
  const placed = { ...sections };
  for (const section of SECTION_NAMES) {
    placed[section] = sections[section].filter((card) => {
      if (!held.has(card.tracker.id)) return true;
      cards.set(card.tracker.id, card);
      return false;
    });
  }
  const order = [...held].sort(([, a], [, b]) => a.index - b.index);
  for (const [trackerId, { section, index }] of order) {
    const card = cards.get(trackerId);
    if (card) placed[section].splice(Math.min(index, placed[section].length), 0, card);
  }
  return placed;
}

/** The next ring of each tracker's pending one-off reminder, the earliest when it has several. */
export function pendingOnceReminders(
  reminders: readonly Reminder[],
  trackers: ReadonlyMap<string, Tracker>,
  completions: ReadonlyMap<string, readonly Completion[]>,
  zone: string,
  now: Date,
): Map<string, Date> {
  const rings = new Map<string, Date>();
  for (const reminder of reminders) {
    if (reminder.kind !== 'once') continue;
    const tracker = trackers.get(reminder.trackerId);
    if (!tracker) continue;
    const ring =
      reminderRing(
        engineReminder(reminder),
        tracker,
        completions.get(tracker.id) ?? none,
        zone,
        now,
      )?.at ?? null;
    const earlier = rings.get(tracker.id);
    if (ring && (!earlier || ring < earlier)) rings.set(tracker.id, ring);
  }
  return rings;
}

/*
 * Words. Dates come as `YYYY-MM-DD` and are only written out here; the engine does the math.
 */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEKDAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

const monthDay = (date: CalendarDate) =>
  `${MONTHS[Number(date.slice(5, 7)) - 1]} ${Number(date.slice(8, 10))}`;

/** "Dec 1", with the year when it is not this one: "Dec 1, 2025". */
export function shortDate(date: CalendarDate, today: CalendarDate): string {
  const year = date.slice(0, 4);
  return year === today.slice(0, 4) ? monthDay(date) : `${monthDay(date)}, ${year}`;
}

/** The bold, plain status a card leads with. */
export function statusText(state: TrackerState, today: CalendarDate): string {
  const counted = usageStatus(state);
  if (counted !== null) return counted;
  const days = state.daysUntilDue ?? 0;
  switch (state.status) {
    case 'fresh':
      return `In ${days}d`;
    case 'comingUp':
      return `Due in ${days}d`;
    case 'dueToday':
      return 'Due today';
    case 'overdue':
      return `${-days}d overdue`;
    case 'missed':
      return `Missed ${shortDate(state.missedOn ?? state.dueOn ?? today, today)}`;
    case 'neverLogged':
      return 'Not logged yet';
    case 'unscheduled':
      return elapsedStatus(state.elapsedDays);
  }
}

function ordinal(value: number) {
  const tens = value % 100;
  if (tens >= 11 && tens <= 13) return `${value}th`;
  return `${value}${['th', 'st', 'nd', 'rd'][value % 10] ?? 'th'}`;
}

/** "1st, 15th and 28th". */
function list(items: string[]) {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

const every = (count: number, unit: string) =>
  count === 1 ? `Every ${unit}` : `Every ${count} ${unit}s`;

function relativeRule({ every: count, unit }: RelativeSchedule) {
  return every(count, unit);
}

/** Monday first, as a week reads. */
const weekOrder = (day: number) => (day + 6) % 7;

function calendarRule(schedule: FixedCalendarSchedule) {
  const { interval } = schedule;
  switch (schedule.frequency) {
    case 'daily':
      return interval === 1 ? 'Daily' : every(interval, 'day');
    case 'weekly': {
      const days = [...schedule.weekdays].sort((a, b) => weekOrder(a) - weekOrder(b));
      const names =
        days.length === 1
          ? WEEKDAY_NAMES[days[0] ?? 0]
          : list(days.map((day) => WEEKDAYS[day] ?? ''));
      return interval === 1 ? `Every ${names}` : `Every ${interval} weeks on ${names}`;
    }
    case 'monthly': {
      const on =
        'monthDays' in schedule
          ? `the ${list([...schedule.monthDays].sort((a, b) => a - b).map(ordinal))}`
          : `the ${
              schedule.weekdayOfMonth.ordinal === -1
                ? 'last'
                : ordinal(schedule.weekdayOfMonth.ordinal)
            } ${WEEKDAY_NAMES[schedule.weekdayOfMonth.weekday]}`;
      return interval === 1 ? `Monthly on ${on}` : `Every ${interval} months on ${on}`;
    }
    case 'yearly': {
      const on = monthDay(schedule.anchor);
      return interval === 1 ? `Yearly on ${on}` : `Every ${interval} years on ${on}`;
    }
  }
}

/** A schedule in plain words: "Every 2 weeks", "Monthly on the 1st", "No schedule". */
export function scheduleText(tracker: TrackerSchedule): string {
  switch (tracker.scheduleType) {
    case 'relative':
      return relativeRule(tracker.schedule);
    case 'fixed_calendar':
      return calendarRule(tracker.schedule);
    case 'none':
      return SCHEDULE_TYPE_TEXT.none.name;
    case 'usage':
      return tracker.schedule.every === 1
        ? 'Every use'
        : `Every ${usesText(tracker.schedule.every)}`;
  }
}

/**
 * The line under the status, pairing relative time with concrete dates: `17d / 14d · Last
 * Nov 12` for a relative tracker, its rule and due date for a calendar one, and the count with the
 * date it started from for a usage one: `3 / 5 uses · Since Nov 12`.
 */
export function detailText(tracker: Tracker, state: TrackerState, today: CalendarDate): string {
  if (tracker.scheduleType === 'usage') {
    const since = state.lastCompletedOn;
    return [
      usageCountText(state) ?? scheduleText(tracker),
      since && `Since ${since === today ? 'Today' : shortDate(since, today)}`,
    ]
      .filter(Boolean)
      .join(' · ');
  }
  if (tracker.scheduleType === 'none') {
    const rule = scheduleText(tracker);
    const last = state.lastCompletedOn;
    return last === null
      ? rule
      : `${rule} · Last ${last === today ? 'Today' : shortDate(last, today)}`;
  }
  if (tracker.scheduleType === 'relative') {
    const { elapsedDays, intervalDays, lastCompletedOn } = state;
    if (elapsedDays === null || intervalDays === null || lastCompletedOn === null) {
      return scheduleText(tracker);
    }
    const last = lastCompletedOn === today ? 'Today' : shortDate(lastCompletedOn, today);
    return `${elapsedDays}d / ${intervalDays}d · Last ${last}`;
  }
  const due = state.dueOn ?? state.occurrence;
  const rule = scheduleText(tracker);
  return due === null ? rule : `${rule} · Due ${shortDate(due, today)}`;
}

/** "Missed Dec 1" on the line below, while the status does not say it already. */
export function missedText(state: TrackerState, today: CalendarDate): string | null {
  if (state.missedOn === null || state.status === 'missed') return null;
  return `Missed ${shortDate(state.missedOn, today)}`;
}

/** When a reminder rings, near dates by their names: "Reminder Tue 5:00 PM". */
export function reminderText(on: CalendarDate, time: string, today: CalendarDate): string {
  const days = daysBetween(today, on);
  let day: string;
  if (days === 0) day = 'today';
  else if (days === 1) day = 'tomorrow';
  else if (days > 1 && days < 7) day = WEEKDAYS[weekdayOf(on)] ?? '';
  else day = `${shortDate(on, today)},`;
  return `Reminder ${day} ${time}`;
}

/** What a screen reader hears of a status, where the short form would be cryptic. */
export function statusPhrase(state: TrackerState, today: CalendarDate): string {
  const counted = usagePhrase(state);
  if (counted !== null) return counted;
  const days = state.daysUntilDue ?? 0;
  const plural = (count: number) => `${count} ${count === 1 ? 'day' : 'days'}`;
  switch (state.status) {
    case 'fresh':
      return `Fresh, due in ${plural(days)}`;
    case 'comingUp':
      return `Coming up, due in ${plural(days)}`;
    case 'dueToday':
      return 'Due today';
    case 'overdue':
      return `${plural(-days)} after due`;
    case 'missed':
      return statusText(state, today);
    case 'neverLogged':
      return 'Not logged yet';
    case 'unscheduled':
      return elapsedPhrase(state.elapsedDays);
  }
}
