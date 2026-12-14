import {
  addDays,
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
import { DEMO_PRIMARY_TAGS, DEMO_TAGS, demoTrackers } from './demo';

const zone = 'America/New_York';

/** The demo home on a day, with its completions judged as they are when seeded. */
function demo(today: string) {
  return demoTrackers(today, zone).map((each) => {
    const { name, schedule, primaryTag, tags, done, deleted, ...values } = each;
    const row = createTrackerSchema.parse({
      ...values,
      name,
      schedule,
      id: uuidv7(),
      primaryTagId: null,
    });
    let history: EngineCompletion[] = [];
    for (const { completedOn, completedAt, initial, kind } of done) {
      const instant = completedAt ?? new Date(`${completedOn}T17:00:00Z`);
      const completion = { id: uuidv7(), completedOn, completedAt: instant, initial, kind };
      history = apply(row, history, { type: 'add', completion });
    }
    return {
      row,
      history,
      done,
      primaryTag,
      tags,
      deleted,
      state: trackerState(row, history, today),
    };
  });
}

// Every tracker's whole history is judged on each of 800 days: seconds of work, which a busy runner
// stretches past the default timeout.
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
    has('none', 'unscheduled');
    has('usage', 'comingUp', 'overdue');
    // Uses count from the last Bounce, whatever the day.
    const razor = shown.find(({ row }) => row.name === 'Razor blade')!;
    expect(razor.state).toMatchObject({ phase: 'comingUp', usage: { uses: 4, every: 5 } });
    const fryer = shown.find(({ row }) => row.name === 'Deep clean the air fryer')!;
    expect(fryer.state).toMatchObject({ phase: 'needsBounce', usage: { uses: 9, every: 8 } });
    // A use is for nothing.
    expect(fryer.history.filter(({ kind }) => kind === 'use').map(({ dueOn }) => dueOn)).toEqual(
      Array(9).fill(null),
    );
    // Each section of Pulse, and a tracker on none of them.
    expect(new Set(shown.map(({ state }) => state.phase)).size).toBe(4);
    // A miss that a later completion left behind.
    const bins = shown.find(({ row }) => row.name === 'Recycling bins')!;
    if (bins.row.scheduleType !== 'fixed_calendar') throw new Error('The bins are on a calendar');
    expect(missedOccurrences(bins.row.schedule, bins.history, today)).toEqual([
      addDays(today, -11),
    ]);
    expect(home.filter(({ deleted }) => deleted)).toHaveLength(1);
    expect(home.filter(({ history }) => history.some(({ initial }) => initial))).toHaveLength(1);
    expect(shown.filter(({ history }) => history.length === 0)).toHaveLength(1);

    for (const { done, primaryTag, tags } of home) {
      const days = done.map(({ completedOn }) => completedOn);
      expect([...days].sort()).toEqual(days);
      for (const { completedOn, completedAt } of done) {
        expect(completedOn < today).toBe(true);
        if (completedAt) expect(dateInZone(completedAt, zone)).toBe(completedOn);
      }
      if (primaryTag) expect(DEMO_PRIMARY_TAGS.map(({ name }) => name)).toContain(primaryTag);
      expect(DEMO_TAGS).toEqual(expect.arrayContaining(tags));
    }
  }
}, 30_000);

it('names tags and tags the app takes', () => {
  for (const values of DEMO_PRIMARY_TAGS) {
    createTagSchema.parse({ ...values, id: uuidv7(), position: 'a0' });
  }
  for (const name of DEMO_TAGS) createTagSchema.parse({ id: uuidv7(), name });
});
