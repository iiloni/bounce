import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  addDays,
  addMonths,
  calendarDateSchema,
  dateInZone,
  dateParts,
  dayNumber,
  daysBetween,
  fromDay,
  instantInZone,
  monthDayDate,
  monthStart,
  partsOf,
  timeInZone,
  timeZoneOffset,
  toDay,
  weekdayOf,
  weekdayOrdinalOf,
} from './dates';
import { dates, holds } from './testing/arbitraries';
import { between, plus } from './testing/reference';

const HOUR = 3_600_000;

describe('calendar dates', () => {
  it.each(['2026-11-29', '2028-02-29', '2000-02-29', '1900-01-01', '2999-12-31'])(
    'accepts %s',
    (date) => expect(calendarDateSchema.parse(date)).toBe(date),
  );

  it.each([
    '2026-02-29',
    '2100-02-29',
    '2026-04-31',
    '2026-13-01',
    '2026-00-10',
    '2026-01-00',
    '1899-12-31',
    '3000-01-01',
    '2026-1-1',
    '2026-01-01T00:00',
    ' 2026-01-01',
    '2026-01-01\n',
    '',
  ])('refuses %j', (date) => expect(calendarDateSchema.safeParse(date).success).toBe(false));

  it('throws for anything that is not a date rather than computing with it', () => {
    for (const date of ['2026-02-30', 'soon', '', '2026-1-01x', '2026/01/01', '٢٠٢٦-01-01']) {
      expect(() => addDays(date, 1)).toThrow(RangeError);
      expect(() => daysBetween('2026-01-01', date)).toThrow(RangeError);
    }
    for (const days of [Number.NaN, 0.5, Number.POSITIVE_INFINITY]) {
      expect(() => addDays('2026-01-01', days)).toThrow(RangeError);
    }
    expect(() => addDays('2999-12-31', 4_000_000)).toThrow(RangeError);
  });

  it('counts over month ends, leap days and years', () => {
    expect(addDays('2027-02-28', 1)).toBe('2027-03-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2100-02-28', 1)).toBe('2100-03-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-01-01', -1)).toBe('2026-12-31');
    expect(daysBetween('2028-02-28', '2028-03-01')).toBe(2);
    expect(daysBetween('2026-12-06', '2026-11-29')).toBe(-7);
    expect(weekdayOf('2026-11-29')).toBe(0);
    expect(weekdayOf('1969-12-31')).toBe(3);
  });

  it('agrees with every day of the years in range', () => {
    const last = toDay('9999-12-31');
    for (let day = toDay('0900-01-01'); day <= last; day += 1) {
      const date = new Date(day * 24 * HOUR);
      const { year, month, dayOfMonth } = dateParts(day);
      // Compared without `expect`, which is too slow for three million days.
      if (
        year !== date.getUTCFullYear() ||
        month !== date.getUTCMonth() + 1 ||
        dayOfMonth !== date.getUTCDate() ||
        dayNumber(year, month, dayOfMonth) !== day
      ) {
        expect.fail(`${date.toISOString()} is ${year}-${month}-${dayOfMonth}`);
      }
    }
  });

  it('agrees with a calendar walked day by day', () => {
    holds(
      fc.property(dates(60_000), fc.integer({ min: -3000, max: 3000 }), (date, days) => {
        expect(fromDay(toDay(date))).toBe(date);
        expect(addDays(date, days)).toBe(plus(date, days));
        expect(daysBetween(date, plus(date, days))).toBe(days);
        expect(daysBetween(date, plus(date, days))).toBe(between(date, plus(date, days)));
        expect(weekdayOf(date)).toBe(new Date(`${date}T00:00:00Z`).getUTCDay());
      }),
    );
  });
});

it('puts a month and day in the year given, or the next that has it', () => {
  expect(monthDayDate(3, 4, '2026-12-02')).toBe('2026-03-04');
  expect(monthDayDate(12, 31, '2026-01-01')).toBe('2026-12-31');
  expect(monthDayDate(2, 29, '2026-12-02')).toBe('2028-02-29');
  expect(monthDayDate(2, 29, '2028-06-01')).toBe('2028-02-29');
});

describe('the date in a zone', () => {
  it.each([
    // Either side of midnight.
    ['2026-11-29T04:59:59.999Z', 'America/New_York', '2026-11-28'],
    ['2026-11-29T05:00:00Z', 'America/New_York', '2026-11-29'],
    ['2026-11-29T10:00:00Z', 'Pacific/Kiritimati', '2026-11-30'],
    ['2026-11-29T10:59:59Z', 'Pacific/Pago_Pago', '2026-11-28'],
    ['2026-12-31T18:15:00Z', 'Asia/Kathmandu', '2027-01-01'],
    ['2026-12-31T18:14:59Z', 'Asia/Kathmandu', '2026-12-31'],
    ['2028-02-29T23:30:00Z', 'UTC', '2028-02-29'],
    // New York springs forward at 02:00 and falls back at 02:00.
    ['2027-03-14T04:59:59Z', 'America/New_York', '2027-03-13'],
    ['2027-03-14T05:00:00Z', 'America/New_York', '2027-03-14'],
    ['2027-03-15T03:59:59Z', 'America/New_York', '2027-03-14'],
    ['2027-03-15T04:00:00Z', 'America/New_York', '2027-03-15'],
    ['2026-11-02T04:59:59Z', 'America/New_York', '2026-11-01'],
    ['2026-11-02T05:00:00Z', 'America/New_York', '2026-11-02'],
    // Midnight skipped: São Paulo went from 23:59:59 to 01:00 on 2018-11-04.
    ['2018-11-04T02:59:59Z', 'America/Sao_Paulo', '2018-11-03'],
    ['2018-11-04T03:00:00Z', 'America/Sao_Paulo', '2018-11-04'],
    // The hour before midnight repeated: São Paulo went back from 00:00 to 23:00.
    ['2018-02-18T01:59:59Z', 'America/Sao_Paulo', '2018-02-17'],
    ['2018-02-18T02:00:00Z', 'America/Sao_Paulo', '2018-02-17'],
    ['2018-02-18T02:59:59Z', 'America/Sao_Paulo', '2018-02-17'],
    ['2018-02-18T03:00:00Z', 'America/Sao_Paulo', '2018-02-18'],
    // Midnight itself repeated: Havana goes back from 01:00 to 00:00.
    ['2026-11-01T04:00:00Z', 'America/Havana', '2026-11-01'],
    ['2026-11-01T05:00:00Z', 'America/Havana', '2026-11-01'],
    // A whole date skipped: Apia had no 2011-12-30, Kwajalein no 1993-08-21.
    ['2011-12-30T09:59:59Z', 'Pacific/Apia', '2011-12-29'],
    ['2011-12-30T10:00:00Z', 'Pacific/Apia', '2011-12-31'],
    ['1993-08-21T11:59:59Z', 'Pacific/Kwajalein', '1993-08-20'],
    ['1993-08-21T12:00:00Z', 'Pacific/Kwajalein', '1993-08-22'],
  ])('%s in %s is %s', (instant, zone, date) => {
    expect(dateInZone(new Date(instant), zone)).toBe(date);
    expect(dateInZone(Date.parse(instant), zone)).toBe(date);
  });

  it('never goes back, and skips a date only where a zone did', () => {
    for (const [zone, from, skipped] of [
      ['America/New_York', '2026-03-01', []],
      ['America/Sao_Paulo', '2018-02-01', []],
      ['America/Havana', '2026-10-01', []],
      ['Africa/Cairo', '2026-04-01', []],
      ['Asia/Beirut', '2026-03-01', []],
      ['Australia/Lord_Howe', '2026-03-15', []],
      ['Pacific/Apia', '2011-12-01', ['2011-12-30']],
    ] as const) {
      const start = Date.parse(`${from}T00:00:00Z`);
      const found = new Set<string>();
      let last = dateInZone(start, zone);
      for (let hour = 0; hour < 24 * 60; hour += 1) {
        const date = dateInZone(start + (hour * HOUR) / 1, zone);
        expect(date >= last).toBe(true);
        found.add(date);
        last = date;
      }
      const all = daysBetween(dateInZone(start, zone), last) + 1;
      expect(found.size).toBe(all - skipped.length);
      for (const date of skipped) expect(found.has(date)).toBe(false);
    }
  });

  it('agrees with the wall clock of every zone', () => {
    const zones = Intl.supportedValuesOf('timeZone');
    holds(
      fc.property(
        fc.constantFrom(...zones),
        fc.integer({ min: Date.UTC(1970, 0, 1), max: Date.UTC(2037, 11, 31) }),
        (zone, instant) => {
          const wall = new Date(instant).toLocaleDateString('sv-SE', { timeZone: zone });
          expect(dateInZone(instant, zone)).toBe(wall);
        },
      ),
      1000,
    );
  });

  it.each(['Mars/Olympus', '', '+05:30', 'Europe/Berlin '])('refuses the zone %j', (zone) => {
    expect(() => dateInZone(0, zone)).toThrow(RangeError);
    // Also when asked again, so a bad zone is never kept.
    expect(() => dateInZone(0, zone)).toThrow(RangeError);
  });

  it('reaches both ends of the range', () => {
    expect(dateInZone(Date.UTC(1900, 0, 1), 'UTC')).toBe('1900-01-01');
    expect(dateInZone(Date.UTC(1899, 11, 31, 20), 'Etc/GMT-12')).toBe('1900-01-01');
    expect(dateInZone(Date.UTC(3000, 0, 1, 4), 'Etc/GMT+12')).toBe('2999-12-31');
    expect(() => dateInZone(Date.UTC(1899, 11, 31, 20), 'UTC')).toThrow(RangeError);
  });

  it('refuses an instant that has no date to show', () => {
    const years = [Date.UTC(1899, 11, 1), Date.UTC(3000, 0, 2), Date.UTC(-2025, 5, 1)];
    for (const instant of [Number.NaN, 8.64e15, -8.64e15, ...years]) {
      expect(() => dateInZone(instant, 'UTC')).toThrow(RangeError);
    }
    expect(() => dateInZone(new Date('nonsense'), 'UTC')).toThrow(RangeError);
  });
});

describe('the instant of a time of day in a zone', () => {
  it.each([
    ['2026-07-01', '09:00', 'America/New_York', '2026-07-01T13:00:00.000Z'],
    ['2026-01-01', '09:00', 'Asia/Kolkata', '2026-01-01T03:30:00.000Z'],
    ['2026-12-01', '00:00', 'Pacific/Kiritimati', '2026-11-30T10:00:00.000Z'],
    ['2026-12-01', '23:59', 'Pacific/Pago_Pago', '2026-12-02T10:59:00.000Z'],
    ['2028-02-29', '12:00', 'UTC', '2028-02-29T12:00:00.000Z'],
    // Offsets were to the second once.
    ['1910-06-01', '12:00', 'Asia/Kathmandu', '1910-06-01T06:18:44.000Z'],
    ['1900-01-01', '00:00', 'America/New_York', '1900-01-01T05:00:00.000Z'],
    // A time skipped: 02:30 EST would be 03:30 EDT.
    ['2026-03-08', '01:59', 'America/New_York', '2026-03-08T06:59:00.000Z'],
    ['2026-03-08', '02:30', 'America/New_York', '2026-03-08T07:30:00.000Z'],
    ['2026-03-08', '03:00', 'America/New_York', '2026-03-08T07:00:00.000Z'],
    ['2026-10-04', '02:30', 'Australia/Sydney', '2026-10-03T16:30:00.000Z'],
    ['2026-10-04', '02:15', 'Australia/Lord_Howe', '2026-10-03T15:45:00.000Z'],
    ['2018-11-04', '00:00', 'America/Sao_Paulo', '2018-11-04T03:00:00.000Z'],
    // A time shown twice is the first.
    ['2026-11-01', '01:30', 'America/New_York', '2026-11-01T05:30:00.000Z'],
    ['2026-11-01', '00:30', 'America/Havana', '2026-11-01T04:30:00.000Z'],
    // Apia had no 2011-12-30: a day after the change, as a skipped time is.
    ['2011-12-30', '12:00', 'Pacific/Apia', '2011-12-30T22:00:00.000Z'],
    ['2011-12-31', '12:00', 'Pacific/Apia', '2011-12-30T22:00:00.000Z'],
  ])('%s %s in %s is %s', (date, time, zone, instant) => {
    expect(instantInZone(date, time, zone).toISOString()).toBe(instant);
  });

  it('is what that zone’s clocks show, at noon of any day', () => {
    holds(
      fc.property(
        fc.constantFrom(...Intl.supportedValuesOf('timeZone')),
        fc.integer({ min: toDay('1970-01-02'), max: toDay('2037-12-31') }),
        (zone, day) => {
          const date = fromDay(day);
          const noon = instantInZone(date, '12:00', zone);
          const shown = noon.toLocaleString('sv-SE', { timeZone: zone });
          // A zone that changed sides of the date line skipped a whole day.
          if (shown.startsWith(date)) expect(shown).toBe(`${date} 12:00:00`);
          else expect(dateInZone(noon, zone) > date).toBe(true);
          if (shown.startsWith(date)) expect(dateInZone(noon, zone)).toBe(date);
        },
      ),
      1000,
    );
  });

  it('refuses what is not a date, a time or a zone', () => {
    expect(() => instantInZone('2026-02-30', '12:00', 'UTC')).toThrow(RangeError);
    for (const time of ['24:00', '12:60', '9:00', '12:00:00', '', '1a:00']) {
      expect(() => instantInZone('2026-02-01', time, 'UTC')).toThrow(RangeError);
    }
    expect(() => instantInZone('2026-02-01', '12:00', '+05:30')).toThrow(RangeError);
    expect(() => instantInZone('2026-02-01', '12:00', 'Mars/Olympus')).toThrow(RangeError);
  });
});

describe('partsOf and weekdayOrdinalOf', () => {
  it('reads a date’s parts, and which of its month’s weekdays it is', () => {
    expect(partsOf('2028-02-29')).toEqual({ year: 2028, month: 2, dayOfMonth: 29 });
    expect(weekdayOrdinalOf('2026-12-01')).toBe(1);
    expect(weekdayOrdinalOf('2026-12-28')).toBe(4);
    // A weekday past the 28th is the month's last.
    expect(weekdayOrdinalOf('2026-12-29')).toBe(-1);
    expect(weekdayOrdinalOf('2026-12-31')).toBe(-1);
  });
});

describe('the offset of a zone', () => {
  it('reads as people write it, with daylight saving', () => {
    expect(timeZoneOffset('Asia/Kathmandu', new Date('2026-01-15T12:00:00Z'))).toBe('GMT+5:45');
    expect(timeZoneOffset('America/New_York', new Date('2026-01-15T12:00:00Z'))).toBe('GMT-5');
    expect(timeZoneOffset('America/New_York', new Date('2026-07-15T12:00:00Z'))).toBe('GMT-4');
    expect(timeZoneOffset('UTC', 0)).toBe('GMT');
  });

  it('is empty for a zone this runtime does not know', () => {
    expect(timeZoneOffset('Mars/Olympus', 0)).toBe('');
  });
});

describe('the time of day in a zone', () => {
  it.each([
    ['2026-07-01T13:00:00.000Z', 'America/New_York', '09:00'],
    ['2026-01-01T03:30:59.000Z', 'Asia/Kolkata', '09:00'],
    ['2026-12-02T10:59:00.000Z', 'Pacific/Pago_Pago', '23:59'],
    ['2026-11-30T10:00:00.000Z', 'Pacific/Kiritimati', '00:00'],
    ['1960-06-01T12:34:00.000Z', 'UTC', '12:34'],
  ])('%s in %s is %s', (instant, zone, time) => {
    expect(timeInZone(new Date(instant), zone)).toBe(time);
  });

  it('gives back the time a zone’s instant was made from', () => {
    holds(
      fc.property(
        fc.constantFrom('UTC', 'Europe/Berlin', 'Asia/Kathmandu', 'America/St_Johns'),
        fc.integer({ min: toDay('1980-01-01'), max: toDay('2037-12-31') }),
        fc.integer({ min: 0, max: 23 * 60 + 59 }),
        (zone, day, minutes) => {
          const pad = (value: number) => String(value).padStart(2, '0');
          const time = `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
          const instant = instantInZone(fromDay(day), time, zone).getTime();
          // A time a clock change skipped reads as the one after it.
          const shown = timeInZone(instant, zone);
          if (dateInZone(instant, zone) === fromDay(day)) expect(shown >= time).toBe(true);
        },
      ),
      500,
    );
  });

  it('refuses an unknown zone', () => {
    expect(() => timeInZone(0, 'Mars/Olympus')).toThrow(RangeError);
  });
});

it('moves between months by their first dates', () => {
  expect(monthStart('2026-02-17')).toBe('2026-02-01');
  expect(addMonths('2026-01-31', 1)).toBe('2026-02-01');
  expect(addMonths('2026-01-15', -1)).toBe('2025-12-01');
  expect(addMonths('2026-12-04', 13)).toBe('2028-01-01');
});
