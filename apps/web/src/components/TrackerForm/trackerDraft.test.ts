import type { Tracker } from '@bounce/shared';
import { describe, expect, it } from 'vitest';
import {
  draftOf,
  fieldsOf,
  newDraft,
  type ScheduleDraft,
  scheduleOf,
  trackerEdit,
  wrongPart,
} from './trackerDraft';

const TODAY = '2026-12-02';
const draft = (changes: Partial<ScheduleDraft>) => ({ ...newDraft(TODAY).schedule, ...changes });

const tracker = (schedule: Partial<Tracker>): Tracker =>
  ({
    id: '0192e000-0000-7000-8000-000000000001',
    name: 'Rent',
    notes: null,
    primaryTagId: null,
    leadDays: 10,
    escalation: 'steep',
    priority: 'high',
    durationMinutes: 15,
    energy: 'low',
    deletedAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...schedule,
  }) as Tracker;

describe('a new tracker', () => {
  it('starts every week, done today, with the defaults', () => {
    const fresh = newDraft(TODAY);
    expect(scheduleOf(fresh.schedule, TODAY)).toEqual({
      scheduleType: 'relative',
      schedule: { every: 1, unit: 'week' },
    });
    expect(fresh).toMatchObject({
      lastDone: 'today',
      primaryTagId: null,
      tagIds: [],
      energy: null,
    });
    expect(fieldsOf({ ...fresh, name: '  Sheets ' })).toEqual({
      name: 'Sheets',
      primaryTagId: null,
      leadDays: null,
      escalation: 'standard',
      priority: 'normal',
      durationMinutes: null,
      energy: null,
    });
  });

  it('offers today’s weekday, day of the month and date for a calendar', () => {
    // December 2, 2026 is the first Wednesday of the month.
    expect(newDraft(TODAY).schedule).toMatchObject({
      weekdays: [3],
      monthDays: [2],
      ordinal: 1,
      ordinalWeekday: 3,
      month: 12,
      day: 2,
    });
  });

  it('offers the last weekday of the month past the 28th', () => {
    expect(newDraft('2026-12-31').schedule).toMatchObject({ ordinal: -1, ordinalWeekday: 4 });
  });

  it('says which part holds what keeps it from being saved', () => {
    const good = { ...newDraft(TODAY), name: 'Rent' };
    expect(wrongPart(good, TODAY)).toBeNull();
    expect(wrongPart({ ...good, name: ' ' }, TODAY)).toBe('name');
    expect(wrongPart({ ...good, leadDays: '0' }, TODAY)).toBe('timing');
    expect(wrongPart({ ...good, durationMinutes: '0' }, TODAY)).toBe('effort');
    expect(wrongPart({ ...good, schedule: draft({ every: '' }) }, TODAY)).toBe('schedule');
    const calendar = draft({ mode: 'fixed_calendar' });
    expect(wrongPart({ ...good, schedule: { ...calendar, lateDays: '1000' } }, TODAY)).toBe(
      'timing',
    );
    // A relative schedule has no windows, whatever the form still holds for one.
    expect(wrongPart({ ...good, schedule: draft({ lateDays: '1000' }) }, TODAY)).toBeNull();
  });

  it('needs a name, and numbers within their bounds', () => {
    const fresh = { ...newDraft(TODAY), name: 'Sheets' };
    expect(fieldsOf({ ...fresh, name: '  ' })).toBeNull();
    expect(fieldsOf({ ...fresh, leadDays: '0' })).toBeNull();
    expect(fieldsOf({ ...fresh, leadDays: '366' })).toBeNull();
    expect(fieldsOf({ ...fresh, durationMinutes: '1.5' })).toBeNull();
    expect(fieldsOf({ ...fresh, leadDays: '14', durationMinutes: '90' })).toMatchObject({
      leadDays: 14,
      durationMinutes: 90,
    });
    expect(scheduleOf(draft({ every: '' }), TODAY)).toBeNull();
    expect(scheduleOf(draft({ every: '1000' }), TODAY)).toBeNull();
    expect(scheduleOf(draft({ mode: 'fixed_calendar', weekdays: [] }), TODAY)).toBeNull();
    expect(scheduleOf(draft({ mode: 'fixed_calendar', lateDays: '-1' }), TODAY)).toBeNull();
  });

  it('has no schedule to get wrong with none, and nothing to time', () => {
    const sponge = { ...newDraft(TODAY), name: 'Sponge', schedule: draft({ mode: 'none' }) };
    expect(scheduleOf(draft({ mode: 'none', every: '' }), TODAY)).toEqual({
      scheduleType: 'none',
      schedule: {},
    });
    // Timing is out of sight, so a lead left wrong there is the default.
    expect(wrongPart({ ...sponge, leadDays: '0' }, TODAY)).toBeNull();
    expect(fieldsOf({ ...sponge, leadDays: '0' })).toMatchObject({ leadDays: null });
    expect(fieldsOf({ ...sponge, leadDays: '5' })).toMatchObject({ leadDays: 5 });
  });
});

describe('calendar rules', () => {
  const calendar = { mode: 'fixed_calendar' } as const;
  it.each([
    [
      { frequency: 'daily', interval: '3' },
      { frequency: 'daily', interval: 3 },
    ],
    [
      { frequency: 'weekly', weekdays: [2, 5] },
      { frequency: 'weekly', weekdays: [2, 5] },
    ],
    [
      { frequency: 'monthly', monthDays: [1, 15] },
      { frequency: 'monthly', monthDays: [1, 15] },
    ],
    [
      { frequency: 'monthly', monthlyBy: 'weekday', ordinal: -1, ordinalWeekday: 5 },
      { frequency: 'monthly', weekdayOfMonth: { ordinal: -1, weekday: 5 } },
    ],
    [
      { frequency: 'yearly', month: 3, day: 4 },
      { frequency: 'yearly', anchor: '2026-03-04' },
    ],
    [
      { frequency: 'yearly', month: 2, day: 29 },
      { frequency: 'yearly', anchor: '2028-02-29' },
    ],
  ] as const)('makes %j', (changes, rule) => {
    expect(scheduleOf(draft({ ...calendar, ...changes } as Partial<ScheduleDraft>), TODAY)).toEqual(
      {
        scheduleType: 'fixed_calendar',
        schedule: {
          interval: 1,
          anchor: TODAY,
          startsOn: TODAY,
          earlyDays: null,
          lateDays: null,
          ...rule,
        },
      },
    );
  });

  it('keeps the anchor of the rule being edited, and counts a new rule from today', () => {
    const rent = tracker({
      scheduleType: 'fixed_calendar',
      schedule: {
        frequency: 'monthly',
        interval: 2,
        anchor: '2025-01-01',
        startsOn: '2025-01-02',
        earlyDays: 3,
        lateDays: null,
        monthDays: [1],
      },
    });
    const edited = draftOf(rent, [], TODAY);
    expect(scheduleOf({ ...edited.schedule, lateDays: '5' }, TODAY, rent)).toMatchObject({
      schedule: { anchor: '2025-01-01', startsOn: '2025-01-02', earlyDays: 3, lateDays: 5 },
    });
    expect(scheduleOf({ ...edited.schedule, monthDays: [15] }, TODAY, rent)).toMatchObject({
      schedule: { anchor: TODAY, monthDays: [15] },
    });
  });
});

describe('an edit', () => {
  it('holds the tracker as it is', () => {
    const sheets = tracker({ scheduleType: 'relative', schedule: { every: 3, unit: 'month' } });
    const edited = draftOf(sheets, ['tag-1'], TODAY);
    expect(edited).toMatchObject({
      name: 'Rent',
      tagIds: ['tag-1'],
      leadDays: '10',
      durationMinutes: '15',
      energy: 'low',
      escalation: 'steep',
      priority: 'high',
      schedule: { mode: 'relative', every: '3', unit: 'month' },
    });
    expect(scheduleOf(edited.schedule, TODAY, sheets)).toEqual({
      scheduleType: 'relative',
      schedule: { every: 3, unit: 'month' },
    });
  });

  it('holds a yearly rule’s month and day, and a monthly one’s weekday', () => {
    const yearly = tracker({
      scheduleType: 'fixed_calendar',
      schedule: {
        frequency: 'yearly',
        interval: 1,
        anchor: '2024-02-29',
        startsOn: '2024-01-01',
        earlyDays: null,
        lateDays: 0,
      },
    });
    expect(draftOf(yearly, [], TODAY).schedule).toMatchObject({
      frequency: 'yearly',
      month: 2,
      day: 29,
      lateDays: '0',
      earlyDays: '',
    });
    const monthly = tracker({
      scheduleType: 'fixed_calendar',
      schedule: {
        frequency: 'monthly',
        interval: 1,
        anchor: '2024-02-29',
        startsOn: '2024-01-01',
        earlyDays: null,
        lateDays: null,
        weekdayOfMonth: { ordinal: 2, weekday: 1 },
      },
    });
    expect(draftOf(monthly, [], TODAY).schedule).toMatchObject({
      monthlyBy: 'weekday',
      ordinal: 2,
      ordinalWeekday: 1,
    });
  });
});

describe('an edit of a tracker with no schedule', () => {
  const sponge = tracker({ scheduleType: 'none', schedule: {} });

  it('holds it with a new form’s schedule ready for a switch, and keeps its timing', () => {
    const held = draftOf(sponge, [], TODAY);
    expect(held.schedule).toEqual({ ...newDraft(TODAY).schedule, mode: 'none' });
    expect(held).toMatchObject({ leadDays: '10', escalation: 'steep', priority: 'high' });
    expect(trackerEdit(sponge, held, held, TODAY)).toMatchObject({
      changes: {},
      schedule: undefined,
    });
    const relative = { ...held, schedule: { ...held.schedule, mode: 'relative' as const } };
    expect(trackerEdit(sponge, held, relative, TODAY)).toMatchObject({
      changes: {},
      schedule: { scheduleType: 'relative', schedule: { every: 1, unit: 'week' } },
    });
  });
});

describe('an edit', () => {
  const rent = tracker({
    scheduleType: 'fixed_calendar',
    schedule: {
      frequency: 'monthly',
      interval: 1,
      anchor: '2025-01-01',
      startsOn: '2025-01-02',
      earlyDays: null,
      lateDays: 5,
      monthDays: [1],
    },
  });
  const initial = draftOf(rent, ['tag-1', 'tag-2'], TODAY);

  it('changes nothing when nothing changed', () => {
    expect(trackerEdit(rent, initial, initial, TODAY)).toEqual({
      changes: {},
      schedule: undefined,
      tags: { added: [], removed: [] },
    });
  });

  it('carries only the fields that changed, so another device’s changes stay', () => {
    const edited = { ...initial, name: ' Rent and bills ', energy: 'high' as const, leadDays: '' };
    expect(trackerEdit(rent, initial, edited, TODAY)).toEqual({
      changes: { name: 'Rent and bills', energy: 'high', leadDays: null },
      schedule: undefined,
      tags: { added: [], removed: [] },
    });
  });

  it('carries the schedule only when it changed, keeping the rule’s own anchor', () => {
    const edited = { ...initial, schedule: { ...initial.schedule, lateDays: '7' } };
    expect(trackerEdit(rent, initial, edited, TODAY)?.schedule).toEqual({
      scheduleType: 'fixed_calendar',
      schedule: { ...rent.schedule, lateDays: 7 },
    });
    const relative = { ...initial, schedule: { ...initial.schedule, mode: 'relative' as const } };
    expect(trackerEdit(rent, initial, relative, TODAY)?.schedule).toEqual({
      scheduleType: 'relative',
      schedule: { every: 1, unit: 'week' },
    });
  });

  it('adds and takes away only the tags that changed', () => {
    const edited = { ...initial, tagIds: ['tag-2', 'tag-3'] };
    expect(trackerEdit(rent, initial, edited, TODAY)?.tags).toEqual({
      added: ['tag-3'],
      removed: ['tag-1'],
    });
  });

  it('is null while the draft is wrong', () => {
    expect(trackerEdit(rent, initial, { ...initial, name: '  ' }, TODAY)).toBeNull();
    expect(trackerEdit(rent, initial, { ...initial, durationMinutes: '0' }, TODAY)).toBeNull();
    const late = { ...initial, schedule: { ...initial.schedule, lateDays: '1000' } };
    expect(trackerEdit(rent, initial, late, TODAY)).toBeNull();
    const none = { ...initial, schedule: { ...initial.schedule, monthDays: [] } };
    expect(trackerEdit(rent, initial, none, TODAY)).toBeNull();
  });
});
