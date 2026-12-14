import {
  addDays,
  type Completion,
  type CompletionDates,
  completionDates,
  completionSchema,
  dateInZone,
  type EngineCompletion,
  recomputeCompletions,
  type Tracker,
  type TrackerSchedule,
} from '@bounce/shared';
import type { PendingMutation } from '@tanstack/react-db';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  apply,
  remove as removeFrom,
} from '../../../../packages/shared/src/engine/testing/builders';
import {
  complete,
  editCompletion,
  logNotificationBounce,
  type Removal,
  removeCompletion,
  restoreCompletion,
} from './completions';
import { completionCreateRequest, completionUpdateRequest } from './writeRequests';

const mocks = vi.hoisted(() => ({ push: (_: PendingMutation[]) => {} }));
vi.mock('./auth', () => ({ getSignedInUser: () => ({ id: 'user-1' }) }));
// In memory, with every write sent as soon as it is made.
vi.mock('./collections', async () => {
  const { createCollection, createTransaction, localOnlyCollectionOptions } = await import(
    '@tanstack/react-db'
  );
  const { completionSchema, homeSchema, trackerSchema } = await import('@bounce/shared');
  const homesCollection = createCollection(
    localOnlyCollectionOptions({ schema: homeSchema, getKey: ({ id }) => id }),
  );
  const trackersCollection = createCollection(
    localOnlyCollectionOptions({ schema: trackerSchema, getKey: ({ id }) => id }),
  );
  const completionsCollection = createCollection(
    localOnlyCollectionOptions({ schema: completionSchema, getKey: ({ id }) => id }),
  );
  return {
    homesCollection,
    trackersCollection,
    completionsCollection,
    write: (mutate: () => void) => {
      const transaction = createTransaction({
        mutationFn: async ({ transaction: { mutations } }) => {
          completionsCollection.utils.acceptMutations({ mutations } as never);
        },
        autoCommit: false,
      });
      transaction.mutate(mutate);
      mocks.push(transaction.mutations);
      void transaction.commit();
      return transaction;
    },
  };
});
const { completionsCollection, homesCollection, trackersCollection } = await import(
  './collections'
);

const HOME = '019bd4c0-0000-7000-8000-000000000001';
const SHEETS = '019bd4c0-0000-7000-8000-000000000002';
const every = (count: number): TrackerSchedule => ({
  scheduleType: 'relative',
  schedule: { every: count, unit: 'day' },
});
const weekly = (changes: object = {}): TrackerSchedule => ({
  scheduleType: 'fixed_calendar',
  schedule: {
    frequency: 'weekly',
    interval: 1,
    anchor: '2026-01-01',
    startsOn: '2026-09-01',
    earlyDays: null,
    lateDays: null,
    weekdays: [0],
    ...changes,
  } as Extract<TrackerSchedule, { scheduleType: 'fixed_calendar' }>['schedule'],
});

function reschedule(schedule: TrackerSchedule) {
  trackersCollection.update(SHEETS, (tracker) => {
    Object.assign(tracker, schedule);
  });
}
const plan = () => trackersCollection.get(SHEETS) as Tracker;

/**
 * The server, as far as completions go: the engine, and what a request and its tombstones say.
 * It knows nothing of the device but the requests.
 */
function referenceServer() {
  type Row = EngineCompletion & CompletionDates & { note: string | null };
  let rows: Row[] = [];
  const tombstones = new Map<
    string,
    { restore: ReturnType<typeof removeFrom>['restore']; dates: CompletionDates }
  >();
  const wire = <T extends { completedAt: string }>(body: T) => ({
    ...body,
    completedAt: new Date(body.completedAt),
  });
  /** The rows as the engine leaves them, with what the request says of the changed one. */
  const take = (next: EngineCompletion[], changed?: Partial<Row> & { id: string }) => {
    rows = next.map((row) => ({ ...row, ...(changed?.id === row.id ? changed : {}) }) as Row);
  };
  return {
    rows: () => rows,
    push(mutations: PendingMutation[]) {
      for (const { type, changes, modified, original, key } of JSON.parse(
        JSON.stringify(mutations.map(({ collection, ...rest }) => rest)),
      ) as PendingMutation[]) {
        const now = new Date();
        if (type === 'insert') {
          const { restores, ...body } = wire(completionCreateRequest(modified));
          const kept = restores === undefined ? undefined : tombstones.get(restores);
          const dates = kept?.dates ?? completionDates(body, now);
          const row = { ...body, ...dates };
          const { id, completedOn, completedAt, initial, kind } = row;
          const completion = { id, completedOn, completedAt, initial, kind };
          take(
            kept
              ? kept.restore(plan(), rows, id)
              : apply(plan(), rows, { type: 'add', completion }),
            row,
          );
        } else if (type === 'update') {
          const body = completionUpdateRequest({ changes, modified });
          if (!body) continue;
          const { note, ...sent } = body;
          const id = String(key);
          const row = rows.find((each) => each.id === id)!;
          const dates = sent.completedAt ? completionDates(wire(sent as never), now) : null;
          const moved =
            dates &&
            (dates.completedOn !== row.completedOn || +dates.completedAt !== +row.completedAt);
          const changed = { id, ...dates, ...(note === undefined ? {} : { note }) };
          take(moved ? apply(plan(), rows, { type: 'edit', ...changed, ...dates }) : rows, changed);
        } else {
          const row = rows.find(({ id }) => id === (original as Completion).id)!;
          const { completedAt, timeKnown, completedOn, zone } = row;
          const { rows: left, restore } = removeFrom(plan(), rows, row.id);
          tombstones.set(row.id, { restore, dates: { completedAt, timeKnown, completedOn, zone } });
          take(left);
        }
      }
    },
  };
}

const onDevice = () =>
  [...completionsCollection.values()]
    .map(
      ({
        id,
        completedAt,
        timeKnown,
        completedOn,
        zone,
        dueOn,
        outsideWindow,
        initial,
        kind,
        note,
      }) => ({
        id,
        completedAt: new Date(completedAt),
        timeKnown,
        completedOn,
        zone,
        dueOn,
        outsideWindow,
        initial,
        kind,
        note,
      }),
    )
    .sort((a, b) => (a.id < b.id ? -1 : 1));
const expectAgreement = (server: ReturnType<typeof referenceServer>) =>
  expect(onDevice()).toEqual([...server.rows()].sort((a, b) => (a.id < b.id ? -1 : 1)));

const stored = (id: string) => completionSchema.parse(completionsCollection.get(id));

/** What was done, by date, as "2026-10-01 for 2026-09-15". */
const history = () =>
  [...completionsCollection.values()]
    .sort((a, b) => (a.completedAt < b.completedAt ? -1 : 1))
    .map(({ completedOn, dueOn }) => `${completedOn} for ${dueOn}`);

let server: ReturnType<typeof referenceServer>;
let pushed: PendingMutation[][];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-30T20:00:00.000Z') });
  for (const { id } of [...completionsCollection.values()]) completionsCollection.delete(id);
  if (trackersCollection.has(SHEETS)) trackersCollection.delete(SHEETS);
  if (homesCollection.has(HOME)) homesCollection.delete(HOME);
  const times = { createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' };
  homesCollection.insert({ id: HOME, timeZone: 'Asia/Kathmandu', ...times });
  trackersCollection.insert({
    id: SHEETS,
    name: 'Bed sheets',
    notes: null,
    primaryTagId: null,
    ...every(14),
    leadDays: null,
    escalation: 'standard',
    priority: 'normal',
    durationMinutes: null,
    energy: null,
    deletedAt: null,
    ...times,
  } as Tracker);
  server = referenceServer();
  pushed = [];
  mocks.push = (mutations) => {
    pushed.push(mutations);
    server.push(mutations);
  };
});

function move(timeZone: string) {
  homesCollection.update(HOME, (home) => {
    home.timeZone = timeZone;
  });
}

describe('completing', () => {
  it('is now, on the home’s date, by the signed-in user', () => {
    const id = complete(SHEETS)!;
    expect(stored(id)).toEqual({
      id,
      trackerId: SHEETS,
      completedAt: '2026-11-30T20:00:00.000Z',
      timeKnown: true,
      // 01:45 the next morning there.
      completedOn: '2026-12-01',
      zone: 'Asia/Kathmandu',
      dueOn: null,
      outsideWindow: false,
      initial: false,
      kind: 'complete',
      note: null,
      completedBy: 'user-1',
      createdAt: '2026-11-30T20:00:00.000Z',
    });
    expectAgreement(server);
  });

  it('reads the date in the zone the home has then', () => {
    const before = complete(SHEETS)!;
    move('America/New_York');
    const after = complete(SHEETS)!;
    expect(completionsCollection.get(before)).toMatchObject({ completedOn: '2026-12-01' });
    expect(completionsCollection.get(after)).toMatchObject({
      completedOn: '2026-11-30',
      zone: 'America/New_York',
    });
  });

  it('on a day is at its noon, at most now', () => {
    move('America/New_York');
    const noon = complete(SHEETS, { on: '2026-11-01' })!;
    const ahead = complete(SHEETS, { on: '2026-12-25' }, 'Early')!;
    expect(completionsCollection.get(noon)).toMatchObject({
      completedAt: '2026-11-01T17:00:00.000Z',
      timeKnown: false,
      completedOn: '2026-11-01',
    });
    expect(completionsCollection.get(ahead)).toMatchObject({
      completedAt: '2026-11-30T17:00:00.000Z',
      completedOn: '2026-11-30',
      note: 'Early',
    });
    expectAgreement(server);
  });

  it('in the past shows what it makes the next one be for, in the same write', () => {
    complete(SHEETS, { on: '2026-09-01' });
    complete(SHEETS, { on: '2026-10-20' });
    expect(pushed).toHaveLength(2);
    complete(SHEETS, { on: '2026-10-01' });
    expect(pushed).toHaveLength(3);
    expect(pushed[2]!.map(({ type }) => type)).toEqual(['insert', 'update']);
    expect(history()).toEqual([
      '2026-09-01 for null',
      '2026-10-01 for 2026-09-15',
      '2026-10-20 for 2026-10-15',
    ]);
  });

  it('does nothing for a tracker that is gone', () => {
    trackersCollection.delete(SHEETS);
    expect(complete(SHEETS)).toBeNull();
    expect(pushed).toEqual([]);
  });
});

describe('a Bounce from an Android notification', () => {
  const PHONE_ID = '019bd4c0-0000-7000-8000-0000000000c1';
  const tapped = new Date('2026-11-30T19:58:00.000Z');

  it('is logged under the phone’s id, at the tap, on the home’s date', () => {
    expect(logNotificationBounce(PHONE_ID, SHEETS, tapped)).not.toBeNull();
    expect(stored(PHONE_ID)).toMatchObject({
      trackerId: SHEETS,
      completedAt: tapped.toISOString(),
      timeKnown: true,
      completedOn: '2026-12-01',
      zone: 'Asia/Kathmandu',
      initial: false,
      note: null,
    });
    expectAgreement(server);
  });

  it('is logged once, however often the phone hands it over', () => {
    logNotificationBounce(PHONE_ID, SHEETS, tapped);
    expect(logNotificationBounce(PHONE_ID, SHEETS, tapped)).toBe('logged');
    expect(pushed).toHaveLength(1);
  });

  it('waits while the tracker or the home is not on the device', () => {
    trackersCollection.delete(SHEETS);
    expect(logNotificationBounce(PHONE_ID, SHEETS, tapped)).toBeNull();
    homesCollection.delete(HOME);
    expect(logNotificationBounce(PHONE_ID, SHEETS, tapped)).toBeNull();
    expect(pushed).toEqual([]);
  });
});

describe('removing', () => {
  it('and undoing that brings the entry back under a new id, after a schedule edit too', () => {
    const ids = ['2026-09-01', '2026-10-01', '2026-10-20'].map(
      (on) => complete(SHEETS, { on }, `On ${on}`)!,
    );
    const before = history();
    const entry = stored(ids[1]!);
    reschedule(every(60));
    const removal = removeCompletion(ids[1]!)!;
    // Without the fields the collection adds.
    expect(removal.completion).toEqual(completionSchema.parse(entry));
    expect(history()).toEqual(['2026-09-01 for null', '2026-10-20 for 2026-10-31']);
    const id = restoreCompletion(removal)!;
    expect(history()).toEqual(before);
    expect(id).not.toBe(ids[1]);
    expect(stored(id)).toEqual({ ...entry, id, restores: ids[1] });
    expectAgreement(server);
    // It can be removed, and that undone, again.
    expect(history().length).toBe(3);
    restoreCompletion(removeCompletion(id)!);
    expect(history()).toEqual(before);
    expectAgreement(server);
  });

  it('what is gone does nothing', () => {
    const id = complete(SHEETS)!;
    const removal = removeCompletion(id)!;
    expect(removeCompletion(id)).toBeNull();
    trackersCollection.delete(SHEETS);
    expect(restoreCompletion(removal)).toBeNull();
    expect(pushed).toHaveLength(2);
  });
});

describe('editing', () => {
  it('moves it, with the targets that depend on it, and leaves the rest', () => {
    const [, second] = ['2026-09-01', '2026-10-01', '2026-10-20', '2026-11-10'].map(
      (on) => complete(SHEETS, { on })!,
    );
    editCompletion(second!, { done: { on: '2026-10-25' } });
    expect(history()).toEqual([
      '2026-09-01 for null',
      '2026-10-20 for 2026-10-15',
      '2026-10-25 for 2026-11-03',
      '2026-11-10 for 2026-11-08',
    ]);
    expectAgreement(server);
  });

  it('a note sends a note', () => {
    const id = complete(SHEETS)!;
    reschedule(every(3));
    editCompletion(id, { note: 'Quick' });
    expect(pushed[1]!.map(({ changes }) => changes)).toEqual([{ note: 'Quick' }]);
    editCompletion(id, { note: null });
    expect(completionsCollection.get(id)).toMatchObject({ note: null });
    editCompletion('019bd4c0-0000-7000-8000-00000000000f', { note: 'Gone' });
    expect(pushed).toHaveLength(3);
  });
});

it.each([1, 2, 3, 4, 5, 6])('shows what the server will have, whatever is done: %i', (seed) => {
  let state = seed * 0x9e3779b9;
  const random = (below: number) => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % below;
  };
  const pick = <T>(list: readonly T[]) => list[random(list.length)]!;
  const schedules = [
    every(1),
    every(6),
    weekly(),
    weekly({ weekdays: [1, 4], earlyDays: 0 }),
    weekly({ startsOn: '2026-10-20', lateDays: 1 }),
  ];
  const removals: Removal[] = [];
  const done = () =>
    pick([
      { on: addDays('2026-10-10', random(60)) },
      // Around the hour New York's clocks go back, and either side of its midnights.
      { at: new Date(Date.UTC(2026, 9, 20 + random(20), random(24), 30 * random(2))) },
      undefined,
    ]);
  for (let step = 0; step < 80; step += 1) {
    vi.setSystemTime(Date.now() + random(3) * 3_600_000);
    const rows = [...completionsCollection.values()];
    const choice = random(12);
    if (choice < 4 || rows.length === 0) complete(SHEETS, done());
    else if (choice < 6) editCompletion(pick(rows).id, { done: done() ?? { at: new Date() } });
    else if (choice < 7) editCompletion(pick(rows).id, { note: `Note ${step}` });
    else if (choice < 9) removals.push(removeCompletion(pick(rows).id)!);
    else if (choice < 10 && removals.length > 0)
      restoreCompletion(removals.splice(random(removals.length), 1)[0]!);
    else if (choice < 11) reschedule(pick(schedules));
    else move(pick(['America/New_York', 'Asia/Kathmandu', 'Pacific/Kiritimati']));
    expectAgreement(server);
  }
  expect(pushed.length).toBeGreaterThan(40);
  const [row] = server.rows();
  expect(dateInZone(row!.completedAt, row!.zone)).toBe(row!.completedOn);
  expect(recomputeCompletions(plan(), server.rows(), { type: 'remove', id: row!.id })).toBeTruthy();
});
