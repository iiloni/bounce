import {
  addDays,
  createCategorySchema,
  createTagSchema,
  createTrackerSchema,
  dateInZone,
  type EngineCompletion,
  missedOccurrences,
  trackerState,
} from '@bounce/shared';
import { uuidv7 } from 'uuidv7';
import { expect, it } from 'vitest';
import { apply } from '../../../../packages/shared/src/engine/testing/builders';
import { DEMO_CATEGORIES, DEMO_TAGS, demoTrackers } from './demo';

const zone = 'America/New_York';

/** The demo home on a day, with its completions judged as they are when seeded. */
function demo(today: string) {
  return demoTrackers(today, zone).map((each) => {
    const { name, schedule, category, tags, done, deleted, ...values } = each;
    const row = createTrackerSchema.parse({
      ...values,
      name,
      schedule,
      id: uuidv7(),
      categoryId: null,
    });
    let history: EngineCompletion[] = [];
    for (const { completedOn, completedAt, initial } of done) {
      const instant = completedAt ?? new Date(`${completedOn}T17:00:00Z`);
      const completion = { id: uuidv7(), completedOn, completedAt: instant, initial };
      history = apply(row, history, { type: 'add', completion });
    }
    return {
      row,
      history,
      done,
      category,
      tags,
      deleted,
      state: trackerState(row, history, today),
    };
  });
}

it('shows everything there is to see, whatever the day', () => {
  // Over a leap day and every weekday and month length.
  for (let day = 0; day < 800; day += 1) {
    const today = addDays('2027-01-01', day);
    const home = demo(today);
    const shown = home.filter(({ deleted }) => !deleted);
    const has = (type: string, ...statuses: string[]) => {
      const found = shown.filter(({ row }) => row.scheduleType === type);
      const all = new Set(found.map(({ state }) => state.status));
      expect([...all], `${type} on ${today}`).toEqual(expect.arrayContaining(statuses));
    };
    has('relative', 'fresh', 'comingUp', 'dueToday', 'overdue', 'neverLogged');
    has('fixed_calendar', 'fresh', 'comingUp', 'dueToday', 'missed');
    expect(new Set(shown.map(({ state }) => state.phase)).size).toBe(3);
    // A miss that a later completion left behind.
    const bins = shown.find(({ row }) => row.name === 'Recycling bins')!;
    if (bins.row.scheduleType !== 'fixed_calendar') throw new Error('The bins are on a calendar');
    expect(missedOccurrences(bins.row.schedule, bins.history, today)).toEqual([
      addDays(today, -11),
    ]);
    expect(home.filter(({ deleted }) => deleted)).toHaveLength(1);
    expect(home.filter(({ history }) => history.some(({ initial }) => initial))).toHaveLength(1);
    expect(shown.filter(({ history }) => history.length === 0)).toHaveLength(1);

    for (const { done, category, tags } of home) {
      const days = done.map(({ completedOn }) => completedOn);
      expect([...days].sort()).toEqual(days);
      for (const { completedOn, completedAt } of done) {
        expect(completedOn < today).toBe(true);
        if (completedAt) expect(dateInZone(completedAt, zone)).toBe(completedOn);
      }
      if (category) expect(DEMO_CATEGORIES.map(({ name }) => name)).toContain(category);
      expect(DEMO_TAGS).toEqual(expect.arrayContaining(tags));
    }
  }
});

it('names categories and tags the app takes', () => {
  for (const values of DEMO_CATEGORIES) {
    createCategorySchema.parse({ ...values, id: uuidv7(), position: 'a0' });
  }
  for (const name of DEMO_TAGS) createTagSchema.parse({ id: uuidv7(), name });
});
