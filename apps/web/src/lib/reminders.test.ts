import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reminderCreateRequest, reminderUpdateRequest } from './writeRequests';

const mocks = vi.hoisted(() => ({
  writes: [] as { type: string; key: unknown; changes: object; modified: object }[][],
  timeZone: 'Asia/Kathmandu',
}));
vi.mock('./auth', () => ({ getSignedInUser: () => ({ id: 'user-1' }) }));
vi.mock('./completions', () => ({ homeZone: () => mocks.timeZone }));
// In memory, with every write recorded as the outbox would keep it.
vi.mock('./collections', async () => {
  const { createCollection, createTransaction, localOnlyCollectionOptions } = await import(
    '@tanstack/react-db'
  );
  const { reminderSchema } = await import('@bounce/shared');
  return {
    remindersCollection: createCollection(
      localOnlyCollectionOptions({
        id: 'reminders',
        schema: reminderSchema,
        getKey: ({ id }) => id,
      }),
    ),
    write: (mutate: () => void) => {
      const transaction = createTransaction({
        mutationFn: async () => new Promise(() => {}),
        autoCommit: false,
      });
      transaction.mutate(mutate);
      mocks.writes.push(
        transaction.mutations.map(({ type, key, changes, modified }) => ({
          type,
          key,
          changes,
          modified,
        })),
      );
      void transaction.commit();
      return transaction;
    },
  };
});
const { remindersCollection } = await import('./collections');
const {
  addDueReminder,
  addOnceReminder,
  editDueReminder,
  moveOnceReminder,
  removeReminder,
  snoozeReminder,
} = await import('./reminders');

const trackerId = '019bd4c0-0000-7000-8000-0000000000a1';
/** What the last write sends. */
function lastRequest() {
  const [mutation] = mocks.writes.at(-1)!;
  if (mutation!.type === 'insert') return reminderCreateRequest(mutation!.modified);
  if (mutation!.type === 'update') return reminderUpdateRequest(mutation!);
  return 'delete';
}

beforeEach(() => {
  // A quarter to six in the morning of Dec 3 in Kathmandu.
  vi.useFakeTimers({ now: new Date('2026-12-03T00:00:00.000Z'), toFake: ['Date'] });
  mocks.writes = [];
});
afterEach(() => vi.useRealTimers());

describe('a due reminder', () => {
  it('is added for the user, with what the server sets left to it', () => {
    const id = addDueReminder(trackerId, { daysBefore: 2, time: '09:00', repeatDaily: true });
    expect(remindersCollection.get(id)).toMatchObject({
      trackerId,
      userId: 'user-1',
      kind: 'due',
      daysBefore: 2,
      time: '09:00',
      repeatDaily: true,
      snoozedUntil: null,
      snoozedFor: null,
      firedAt: null,
    });
    expect(lastRequest()).toEqual({
      id,
      trackerId,
      kind: 'due',
      daysBefore: 2,
      time: '09:00',
      repeatDaily: true,
    });
  });

  it('is refused before it is queued when the server would refuse it', () => {
    for (const fields of [
      { daysBefore: -1, time: '09:00', repeatDaily: false },
      { daysBefore: 1, time: '9:00', repeatDaily: false },
    ]) {
      expect(() => addDueReminder(trackerId, fields)).toThrow();
    }
    expect(mocks.writes).toEqual([]);
  });

  it('sends only the fields edited', () => {
    const id = addDueReminder(trackerId, { daysBefore: 2, time: '09:00', repeatDaily: false });
    editDueReminder(id, { time: '18:30' });
    expect(remindersCollection.get(id)).toMatchObject({ daysBefore: 2, time: '18:30' });
    expect(lastRequest()).toEqual({ time: '18:30' });
  });

  it('snoozes for the due date its ring was for', () => {
    const id = addDueReminder(trackerId, { daysBefore: 0, time: '09:00', repeatDaily: false });
    const until = new Date('2026-12-05T04:00:00.000Z');
    expect(() => snoozeReminder(id, until, null)).toThrow();
    snoozeReminder(id, until, '2026-12-05');
    expect(lastRequest()).toEqual({ snoozedUntil: until.toISOString(), snoozedFor: '2026-12-05' });
  });
});

describe('a one-off', () => {
  it('is set on the home’s date, in the home’s zone unless told another', () => {
    const id = addOnceReminder(trackerId, '2026-12-04T17:00');
    expect(remindersCollection.get(id)).toMatchObject({
      kind: 'once',
      localAt: '2026-12-04T17:00',
      timeZone: 'Asia/Kathmandu',
      setOn: '2026-12-03',
      setAt: '2026-12-03T00:00:00.000Z',
    });
    expect(lastRequest()).toEqual({
      id,
      trackerId,
      kind: 'once',
      localAt: '2026-12-04T17:00',
      timeZone: 'Asia/Kathmandu',
      setOn: '2026-12-03',
    });
    const tokyo = addOnceReminder(trackerId, '2026-12-04T17:00', 'Asia/Tokyo');
    expect(remindersCollection.get(tokyo)).toMatchObject({ timeZone: 'Asia/Tokyo' });
    expect(() => addOnceReminder(trackerId, '2026-12-04 17:00')).toThrow();
  });

  it('is set anew when moved, dropping its snooze', () => {
    const id = addOnceReminder(trackerId, '2026-12-04T17:00');
    snoozeReminder(id, new Date('2026-12-04T12:00:00.000Z'), '2026-12-04');
    expect(lastRequest()).toEqual({ snoozedUntil: '2026-12-04T12:00:00.000Z', snoozedFor: null });
    vi.setSystemTime(new Date('2026-12-04T00:00:00.000Z'));
    moveOnceReminder(id, '2026-12-05T08:00');
    expect(remindersCollection.get(id)).toMatchObject({
      localAt: '2026-12-05T08:00',
      setOn: '2026-12-04',
      setAt: '2026-12-04T00:00:00.000Z',
      snoozedUntil: null,
    });
    expect(lastRequest()).toEqual({
      localAt: '2026-12-05T08:00',
      timeZone: 'Asia/Kathmandu',
      setOn: '2026-12-04',
      snoozedUntil: null,
      snoozedFor: null,
    });
  });

  it('takes no fields of a due reminder', () => {
    const id = addOnceReminder(trackerId, '2026-12-04T17:00');
    const writes = mocks.writes.length;
    expect(() => editDueReminder(id, { time: '08:00' })).toThrow();
    expect(mocks.writes).toHaveLength(writes);
    expect(remindersCollection.get(id)).not.toHaveProperty('time');
  });

  it('is removed once, and not again', () => {
    const id = addOnceReminder(trackerId, '2026-12-04T17:00');
    removeReminder(id);
    expect(lastRequest()).toBe('delete');
    const writes = mocks.writes.length;
    removeReminder(id);
    expect(mocks.writes).toHaveLength(writes);
  });
});
