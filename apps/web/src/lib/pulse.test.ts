import { type Tracker, trackerState } from '@bounce/shared';
import { describe, expect, it } from 'vitest';
import {
  byTracker,
  completion,
  monthlyTracker,
  onceReminder,
  relativeTracker,
  unscheduledTracker,
  usageTracker,
  use,
} from '@/test/trackers';
import {
  detailText,
  emphasisOf,
  missedText,
  pendingOnceReminders,
  placeHeld,
  placeOf,
  pulseSections,
  reminderText,
  scheduleText,
  shortDate,
  statusPhrase,
  statusText,
} from './pulse';

const TODAY = '2026-12-03';

/** What a card says of a tracker today: status, the line below, and the Missed line. */
function card(tracker: Tracker, ...done: string[][]) {
  const rows = done.map(([on, dueOn]) => completion(tracker.id, on!, dueOn ?? null));
  const state = trackerState(tracker, rows, TODAY);
  return {
    phase: state.phase,
    status: statusText(state, TODAY),
    detail: detailText(tracker, state, TODAY),
    missed: missedText(state, TODAY),
  };
}

describe('the words on a card', () => {
  it('pairs relative time with the date it was last done', () => {
    expect(card(relativeTracker('Bed sheets', 14), ['2026-11-16'])).toEqual({
      phase: 'needsBounce',
      status: '3d overdue',
      detail: '17d / 14d · Last Nov 16',
      missed: null,
    });
    expect(card(relativeTracker('Vacuum', 14), [TODAY])).toMatchObject({
      phase: 'fresh',
      status: 'In 14d',
      detail: '0d / 14d · Last Today',
    });
    expect(card(relativeTracker('Fridge', 30), ['2026-11-06'])).toMatchObject({
      phase: 'comingUp',
      status: 'Due in 3d',
    });
    expect(card(relativeTracker('Plants', 7), ['2026-11-26'])).toMatchObject({
      phase: 'needsBounce',
      status: 'Due today',
    });
    expect(card(relativeTracker('Gutters', 400), ['2025-12-20']).detail).toBe(
      '348d / 400d · Last Dec 20, 2025',
    );
  });

  it('reads a tracker never logged plainly, with its schedule', () => {
    expect(card(relativeTracker('Water filter', 60))).toEqual({
      phase: 'needsBounce',
      status: 'Not logged yet',
      detail: 'Every 60 days',
      missed: null,
    });
  });

  it('gives a calendar tracker its rule and due date, and the miss on the line below', () => {
    const rent = monthlyTracker('Rent', [1], '2026-10-01');
    expect(card(rent, ['2026-10-01', '2026-10-01'])).toEqual({
      phase: 'needsBounce',
      status: '2d overdue',
      detail: 'Monthly on the 1st · Due Dec 1',
      missed: 'Missed Nov 1',
    });
    expect(card(rent, ['2026-10-01', '2026-10-01'], ['2026-11-01', '2026-11-01'])).toMatchObject({
      missed: null,
    });
  });

  it('says Missed as the status once a late window has closed, and not again below it', () => {
    const rent = monthlyTracker('Rent', [1], '2026-10-01');
    const strict = { ...rent, schedule: { ...rent.schedule, lateDays: 0 } } as Tracker;
    expect(card(strict, ['2026-11-01', '2026-11-01'])).toMatchObject({
      status: 'Missed Dec 1',
      missed: null,
    });
  });

  it('gives screen readers whole words', () => {
    const state = trackerState(
      relativeTracker('Bed sheets', 14),
      [completion('x', '2026-11-18')],
      TODAY,
    );
    expect(statusPhrase(state, TODAY)).toBe('1 day after due');
  });

  it('writes the year only when it is not this one', () => {
    expect(shortDate('2026-01-05', TODAY)).toBe('Jan 5');
    expect(shortDate('2027-01-05', TODAY)).toBe('Jan 5, 2027');
  });
});

describe('schedules in words', () => {
  const calendar = (schedule: object) =>
    scheduleText({
      scheduleType: 'fixed_calendar',
      schedule: {
        interval: 1,
        anchor: '2026-04-15',
        startsOn: '2026-01-01',
        earlyDays: null,
        lateDays: null,
        ...schedule,
      },
    } as Tracker);

  it('names relative intervals', () => {
    expect(scheduleText(relativeTracker('A', 1))).toBe('Every day');
    const relative = (every: number, unit: 'week' | 'month') =>
      scheduleText({ scheduleType: 'relative', schedule: { every, unit } });
    expect(relative(2, 'week')).toBe('Every 2 weeks');
    expect(relative(1, 'month')).toBe('Every month');
    expect(scheduleText({ scheduleType: 'none', schedule: {} })).toBe('No schedule');
  });

  it('names calendar rules', () => {
    expect(calendar({ frequency: 'daily' })).toBe('Daily');
    expect(calendar({ frequency: 'daily', interval: 3 })).toBe('Every 3 days');
    expect(calendar({ frequency: 'weekly', weekdays: [4] })).toBe('Every Thursday');
    expect(calendar({ frequency: 'weekly', interval: 2, weekdays: [0, 4, 1] })).toBe(
      'Every 2 weeks on Mon, Thu and Sun',
    );
    expect(calendar({ frequency: 'monthly', monthDays: [15, 1] })).toBe(
      'Monthly on the 1st and 15th',
    );
    expect(calendar({ frequency: 'monthly', monthDays: [11, 22, 31] })).toBe(
      'Monthly on the 11th, 22nd and 31st',
    );
    expect(
      calendar({ frequency: 'monthly', interval: 3, weekdayOfMonth: { ordinal: 2, weekday: 2 } }),
    ).toBe('Every 3 months on the 2nd Tuesday');
    expect(calendar({ frequency: 'monthly', weekdayOfMonth: { ordinal: -1, weekday: 5 } })).toBe(
      'Monthly on the last Friday',
    );
    expect(calendar({ frequency: 'yearly' })).toBe('Yearly on Apr 15');
  });
});

it('names a reminder’s day by how near it is', () => {
  expect(reminderText(TODAY, '5:00 PM', TODAY)).toBe('Reminder today 5:00 PM');
  expect(reminderText('2026-12-04', '5:00 PM', TODAY)).toBe('Reminder tomorrow 5:00 PM');
  expect(reminderText('2026-12-08', '5:00 PM', TODAY)).toBe('Reminder Tue 5:00 PM');
  expect(reminderText('2026-12-12', '17:00', TODAY)).toBe('Reminder Dec 12, 17:00');
});

describe('sections', () => {
  it('ranks Needs Bounce, orders the rest by due date, and leaves deleted trackers out', () => {
    const trash = relativeTracker('Trash', 3, { priority: 'high', escalation: 'steep' });
    const sheets = relativeTracker('Bed sheets', 14);
    const filter = relativeTracker('Water filter', 60);
    const fridge = relativeTracker('Fridge', 30);
    const plants = relativeTracker('Plants', 7);
    const vacuum = relativeTracker('Vacuum', 7);
    const car = relativeTracker('Car', 90);
    const gone = relativeTracker('Gone', 3, { deletedAt: '2026-12-01T00:00:00.000Z' });
    const sections = pulseSections(
      [filter, sheets, trash, fridge, plants, vacuum, car, gone],
      byTracker(
        completion(trash.id, '2026-11-24'),
        completion(sheets.id, '2026-11-16'),
        completion(fridge.id, '2026-11-06'),
        completion(plants.id, '2026-11-28'),
        completion(vacuum.id, TODAY),
        completion(car.id, '2026-11-01'),
        completion(gone.id, '2026-10-01'),
      ),
      TODAY,
    );
    const names = (cards: { tracker: Tracker }[]) => cards.map(({ tracker }) => tracker.name);
    expect(names(sections.needsBounce)).toEqual(['Trash', 'Bed sheets', 'Water filter']);
    expect(names(sections.comingUp)).toEqual(['Fridge']);
    expect(names(sections.fresh)).toEqual(['Plants', 'Vacuum', 'Car']);
    expect(sections.needsBounce.map(({ emphasis }) => emphasis)).toEqual([
      'severe',
      'raised',
      'calm',
    ]);
    expect(sections.freshness).toBeGreaterThan(0);
    expect(sections.freshness).toBeLessThan(100);
  });

  it('leaves trackers with no schedule off Pulse and out of Home Freshness %', () => {
    const sponge = unscheduledTracker('Dish sponge');
    const towels = unscheduledTracker('Kitchen towels');
    const vacuum = relativeTracker('Vacuum', 7);
    const rows = byTracker(completion(sponge.id, '2026-09-01'), completion(vacuum.id, TODAY));
    const sections = pulseSections([sponge, towels, vacuum], rows, TODAY);
    const all = [...sections.needsBounce, ...sections.comingUp, ...sections.fresh];
    expect(all.map(({ tracker }) => tracker.name)).toEqual(['Vacuum']);
    expect(sections.freshness).toBe(pulseSections([vacuum], rows, TODAY).freshness);
    expect(pulseSections([sponge, towels], rows, TODAY).freshness).toBeNull();
  });

  it('reads a tracker with no schedule by how long ago it was done', () => {
    const sponge = unscheduledTracker('Dish sponge');
    expect(card(sponge, ['2026-11-28'])).toEqual({
      phase: null,
      status: '5d ago',
      detail: 'No schedule · Last Nov 28',
      missed: null,
    });
    expect(card(sponge, [TODAY])).toMatchObject({
      status: 'Done today',
      detail: 'No schedule · Last Today',
    });
    expect(card(sponge)).toMatchObject({ status: 'Not logged yet', detail: 'No schedule' });
    const state = trackerState(sponge, [completion(sponge.id, '2026-11-28')], TODAY);
    expect(statusPhrase(state, TODAY)).toBe('Done 5 days ago');
  });

  it('counts a usage counter in uses, and orders it after dated trackers', () => {
    const razor = usageTracker('Razor blade', 5);
    const fryer = usageTracker('Air fryer', 8);
    const filter = usageTracker('Water filter', 100);
    const plants = relativeTracker('Plants', 7);
    const uses = (id: string, count: number) =>
      Array.from({ length: count }, (_, i) => use(id, `2026-12-0${(i % 3) + 1}`));
    const rows = byTracker(
      completion(razor.id, '2026-11-28'),
      ...uses(razor.id, 4),
      completion(fryer.id, '2026-11-20'),
      ...uses(fryer.id, 9),
      completion(filter.id, '2026-11-01'),
      ...uses(filter.id, 2),
      completion(plants.id, '2026-11-28'),
    );
    const sections = pulseSections([razor, fryer, filter, plants], rows, TODAY);
    const names = (cards: { tracker: Tracker }[]) => cards.map(({ tracker }) => tracker.name);
    expect(names(sections.needsBounce)).toEqual(['Air fryer']);
    expect(names(sections.comingUp)).toEqual(['Razor blade']);
    expect(names(sections.fresh)).toEqual(['Plants', 'Water filter']);
    expect(sections.freshness).not.toBeNull();
  });

  it('reads a usage counter by its uses since its last Bounce', () => {
    const razor = usageTracker('Razor blade', 5);
    const count = (n: number, bounced = '2026-11-28') => {
      const rows = [
        completion(razor.id, bounced),
        ...Array.from({ length: n }, () => use(razor.id, '2026-12-01')),
      ];
      const state = trackerState(razor, rows, TODAY);
      return {
        phase: state.phase,
        status: statusText(state, TODAY),
        detail: detailText(razor, state, TODAY),
        phrase: statusPhrase(state, TODAY),
      };
    };
    expect(count(3)).toEqual({
      phase: 'fresh',
      status: '2 uses left',
      detail: '3 / 5 uses · Since Nov 28',
      phrase: expect.stringContaining('3 of 5 uses'),
    });
    expect(count(4)).toMatchObject({ phase: 'comingUp', status: '1 use left' });
    expect(count(5)).toMatchObject({ phase: 'needsBounce', status: 'Due now' });
    expect(count(7)).toMatchObject({ phase: 'needsBounce', status: '2 uses over' });
    expect(count(0, TODAY)).toMatchObject({
      status: '5 uses left',
      detail: '0 / 5 uses · Since Today',
    });
    expect(scheduleText(razor)).toBe('Every 5 uses');
  });

  it('has no Home Freshness while nothing has been completed', () => {
    const sections = pulseSections([relativeTracker('Water filter', 60)], new Map(), TODAY);
    expect(sections.freshness).toBeNull();
  });

  it('weighs severity by priority for emphasis', () => {
    const state = trackerState(
      relativeTracker('Windows', 30),
      [completion('x', '2026-10-31')],
      TODAY,
    );
    expect(emphasisOf({ priority: 'low' }, state)).toBe('calm');
    expect(emphasisOf({ priority: 'high' }, state)).toBe('raised');
  });
});

describe('pending one-off reminders', () => {
  const plants = relativeTracker('Plants', 7);
  const trackers = new Map([[plants.id, plants]]);
  const now = new Date(`${TODAY}T09:00:00.000Z`);

  it('gives the next ring of one still ahead, the earliest of several', () => {
    const rings = pendingOnceReminders(
      [
        onceReminder(plants.id, '2026-12-06T17:00', TODAY),
        onceReminder(plants.id, '2026-12-05T17:00', TODAY),
      ],
      trackers,
      new Map(),
      'UTC',
      now,
    );
    expect(rings.get(plants.id)).toEqual(new Date('2026-12-05T17:00:00.000Z'));
  });

  it('leaves out one a completion cancelled, and one that has rung', () => {
    const reminder = onceReminder(plants.id, '2026-12-05T17:00', TODAY);
    expect(
      pendingOnceReminders(
        [reminder],
        trackers,
        byTracker(completion(plants.id, TODAY)),
        'UTC',
        now,
      ).size,
    ).toBe(0);
    const past = onceReminder(plants.id, '2026-12-03T08:00', '2026-12-02');
    expect(pendingOnceReminders([past], trackers, new Map(), 'UTC', now).size).toBe(0);
  });
});

describe('a bounced card held in place', () => {
  const sheets = relativeTracker('Bed sheets', 14);
  const filter = relativeTracker('Water filter', 60);
  const vacuum = relativeTracker('Vacuum', 7);
  const trackers = [sheets, filter, vacuum];
  const before = pulseSections(
    trackers,
    byTracker(completion(sheets.id, '2026-11-16'), completion(vacuum.id, '2026-12-01')),
    TODAY,
  );
  const after = pulseSections(
    trackers,
    byTracker(
      completion(sheets.id, '2026-11-16'),
      completion(sheets.id, TODAY),
      completion(vacuum.id, '2026-12-01'),
    ),
    TODAY,
  );
  const names = (cards: { tracker: Tracker }[]) => cards.map(({ tracker }) => tracker.name);

  it('finds where a card is', () => {
    expect(placeOf(before, sheets.id)).toEqual({ section: 'needsBounce', index: 0 });
    expect(placeOf(before, vacuum.id)).toEqual({ section: 'fresh', index: 0 });
    expect(placeOf(before, 'gone')).toBeNull();
  });

  it('keeps it where it was, with its new state, and Home Freshness % as it is', () => {
    const held = placeHeld(after, new Map([[sheets.id, { section: 'needsBounce', index: 0 }]]));
    expect(names(held.needsBounce)).toEqual(['Bed sheets', 'Water filter']);
    expect(held.needsBounce[0]?.state.status).toBe('fresh');
    expect(names(held.fresh)).toEqual(['Vacuum']);
    expect(held.freshness).toBe(after.freshness);
  });

  it('changes nothing without a hold, and skips a card that is gone', () => {
    expect(placeHeld(after, new Map())).toBe(after);
    const held = placeHeld(after, new Map([['gone', { section: 'needsBounce', index: 0 }]]));
    expect(names(held.needsBounce)).toEqual(['Water filter']);
  });
});
