import { z } from 'zod';

/**
 * Whole calendar dates (ADR 0003). Arithmetic is done on day numbers, so no clock change can
 * move a date, and `dateInZone` is the one place an instant becomes a date.
 */

/** A date as `YYYY-MM-DD`. Two of them compare as text. */
export type CalendarDate = string;

/** Days since 1970-01-01. The engine computes with these; everything it returns is a date. */
export type Day = number;

export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

/**
 * The years a date may be entered in. Wider than any chore needs, and narrow enough that no
 * date worked out from one (`MAX_REPEAT` years away, at most twice over) leaves four digits.
 */
const FIRST_YEAR = 1900;
const LAST_YEAR = 2999;

/**
 * Every state of every tracker passes through these, so they are plain arithmetic rather than
 * `Date` objects. A cycle of the Gregorian calendar is 400 years; years are counted from March,
 * which puts the leap day last, and days from 0000-03-01.
 */
const CYCLE_DAYS = 146_097;
const MARCH_OF_YEAR_0 = -719_468;

export function dayNumber(year: number, month: number, dayOfMonth: number): Day {
  const marchYear = month <= 2 ? year - 1 : year;
  const cycle = Math.floor(marchYear / 400);
  const yearOfCycle = marchYear - cycle * 400;
  const dayOfYear = Math.floor((153 * ((month + 9) % 12) + 2) / 5) + dayOfMonth - 1;
  const leapDays = Math.floor(yearOfCycle / 4) - Math.floor(yearOfCycle / 100);
  return cycle * CYCLE_DAYS + yearOfCycle * 365 + leapDays + dayOfYear + MARCH_OF_YEAR_0;
}

/** The year, month (1 to 12) and day of the month of a day. */
export function dateParts(day: Day) {
  const days = day - MARCH_OF_YEAR_0;
  const cycle = Math.floor(days / CYCLE_DAYS);
  const dayOfCycle = days - cycle * CYCLE_DAYS;
  const yearOfCycle = Math.floor(
    (dayOfCycle -
      Math.floor(dayOfCycle / 1460) +
      Math.floor(dayOfCycle / 36_524) -
      Math.floor(dayOfCycle / 146_096)) /
      365,
  );
  const leapDays = Math.floor(yearOfCycle / 4) - Math.floor(yearOfCycle / 100);
  const dayOfYear = dayOfCycle - yearOfCycle * 365 - leapDays;
  const marchMonth = Math.floor((5 * dayOfYear + 2) / 153);
  const month = marchMonth < 10 ? marchMonth + 3 : marchMonth - 9;
  return {
    year: cycle * 400 + yearOfCycle + (month <= 2 ? 1 : 0),
    month,
    dayOfMonth: dayOfYear - Math.floor((153 * marchMonth + 2) / 5) + 1,
  };
}

export function daysInMonth(year: number, month: number) {
  if (month === 2) return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 29 : 28;
  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31;
}

/** The digits of a number in text, or -1 when they are not all digits. */
function digits(text: string, from: number, to: number) {
  let value = 0;
  for (let index = from; index < to; index += 1) {
    const digit = text.charCodeAt(index) - 48;
    if (!(digit >= 0 && digit <= 9)) return -1;
    value = value * 10 + digit;
  }
  return value;
}

function parse(value: string): Day | null {
  if (value.length !== 10 || value[4] !== '-' || value[7] !== '-') return null;
  const year = digits(value, 0, 4);
  const month = digits(value, 5, 7);
  const dayOfMonth = digits(value, 8, 10);
  if (year < 0 || month < 1 || month > 12 || dayOfMonth < 1) return null;
  if (dayOfMonth > daysInMonth(year, month)) return null;
  return dayNumber(year, month, dayOfMonth);
}

/** The day number of a date. Throws a `RangeError` for anything that is not one. */
export function toDay(date: CalendarDate): Day {
  const day = parse(date);
  if (day === null) throw new RangeError(`Not a calendar date: ${date}`);
  return day;
}

export function fromDay(day: Day): CalendarDate {
  const { year, month, dayOfMonth } = dateParts(day);
  if (!Number.isInteger(day) || year < 0 || year > 9999) {
    throw new RangeError(`Date out of range: day ${day}`);
  }
  // A rule's date before the first tracked one can be in the 900s.
  const years = year < 1000 ? String(year).padStart(4, '0') : year;
  return `${years}-${month < 10 ? '0' : ''}${month}-${dayOfMonth < 10 ? '0' : ''}${dayOfMonth}`;
}

export function dayWeekday(day: Day): Weekday {
  // 1970-01-01 was a Thursday.
  return ((((day + 4) % 7) + 7) % 7) as Weekday;
}

/** A day moved by whole months, on the last day of a month too short for it. */
export function addMonthsToDay(day: Day, months: number): Day {
  const { year, month, dayOfMonth } = dateParts(day);
  const index = year * 12 + (month - 1) + months;
  const toYear = Math.floor(index / 12);
  const toMonth = index - toYear * 12 + 1;
  return dayNumber(toYear, toMonth, Math.min(dayOfMonth, daysInMonth(toYear, toMonth)));
}

/** A real date from 1900 to 2999, as `YYYY-MM-DD`. */
export const calendarDateSchema = z.string().refine((value) => {
  const year = Number(value.slice(0, 4));
  return parse(value) !== null && year >= FIRST_YEAR && year <= LAST_YEAR;
}, 'Use a date from 1900 to 2999, as YYYY-MM-DD');

export function addDays(date: CalendarDate, days: number): CalendarDate {
  return fromDay(toDay(date) + days);
}

/** Whole days from one date to another, negative when `to` is earlier. */
export function daysBetween(from: CalendarDate, to: CalendarDate): number {
  return toDay(to) - toDay(from);
}

/** The weekday of a date: 0 is Sunday. */
export function weekdayOf(date: CalendarDate): Weekday {
  return dayWeekday(toDay(date));
}

/**
 * More than there are zones. Their names are accepted in any case and a client sends its own, so
 * without a limit the server could be made to keep a formatter for every spelling.
 */
const MAX_FORMATTERS = 1000;

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string) {
  let format = formatters.get(timeZone);
  if (!format) {
    // Some engines also take UTC offsets and some do not, so a name is required of all.
    if (!/^[A-Za-z]/.test(timeZone)) throw new RangeError(`Unknown time zone: ${timeZone}`);
    format = new Intl.DateTimeFormat('en-US', {
      timeZone,
      calendar: 'gregory',
      numberingSystem: 'latn',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    if (formatters.size >= MAX_FORMATTERS) formatters.clear();
    formatters.set(timeZone, format);
  }
  return format;
}

/**
 * The date it is in a time zone at an instant. Nothing else may turn an instant into a date:
 * a day that starts later than midnight would be added here and nowhere else (ADR 0003).
 *
 * Throws a `RangeError` for an unknown zone, an invalid instant, or one outside 1900 to 2999.
 */
export function dateInZone(instant: Date | number, timeZone: string): CalendarDate {
  // Years before 1 are printed without their era, and 2026 BC would pass for 2026.
  const instantYear = new Date(instant).getUTCFullYear();
  if (!(instantYear >= FIRST_YEAR - 1 && instantYear <= LAST_YEAR + 1)) {
    throw new RangeError(`Instant out of range: ${Number(instant)}`);
  }
  let year = '';
  let month = '';
  let dayOfMonth = '';
  for (const part of formatter(timeZone).formatToParts(instant)) {
    if (part.type === 'year') year = part.value;
    else if (part.type === 'month') month = part.value;
    else if (part.type === 'day') dayOfMonth = part.value;
  }
  const date = `${year}-${month}-${dayOfMonth}`;
  if (!calendarDateSchema.safeParse(date).success) {
    throw new RangeError(`Instant out of range: ${Number(instant)}`);
  }
  return date;
}
