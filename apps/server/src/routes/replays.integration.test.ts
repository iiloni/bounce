import { addDays, dateInZone, txidResponseSchema } from '@bounce/shared';
import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  expectTxid,
  newCompletion,
  newTag,
  newTracker,
  startTestServer,
  type TestAccount,
  type TestServer,
  testPostgres,
} from '../testing/server';

// A device whose first answer was lost sends the write again, and keeps the change until the
// transaction that this answer names has streamed (`docs/sync.md`, "Taken").

const day = () => dateInZone(new Date(), 'UTC');

// Run inside the worktree stack. The suite migrates and drops its own empty database.
describe.skipIf(!testPostgres)('a write that is sent again', { timeout: 60_000 }, () => {
  let server: TestServer;
  let ada: TestAccount;
  let trackerId: string;

  const send = (path: string, body: unknown, method = 'POST', as = ada) =>
    server.request(path, { body, method, as });
  /** The answer to a write that has nothing left to do. */
  async function replay(path: string, body?: unknown, method = 'POST', as = ada) {
    const answer = await send(path, body, method, as);
    expect(answer.status, await answer.clone().text()).toBe(200);
    const { txid, ...rest } = txidResponseSchema.strict().parse(await answer.json());
    expect(txid).toBeNull();
    return rest;
  }
  const add = (path: string, body: unknown, as = ada) =>
    expectTxid(send(path, body, 'POST', as), 201);
  const reminder = () => ({
    id: uuidv7(),
    trackerId,
    kind: 'due',
    daysBefore: 1,
    time: '09:00',
    repeatDaily: false,
  });

  beforeAll(async () => {
    server = await startTestServer('replays');
    ada = await server.account('UTC');
    const tracker = newTracker();
    trackerId = tracker.id;
    await add('trackers', tracker);
  }, 60_000);
  afterAll(() => server?.stop());

  it.each([
    ['tracker', 'trackers', () => newTracker(), { name: 'Linen' }],
    ['tag', 'tags', () => newTag(), { name: 'Pantry' }],
    ['Bounce', 'completions', () => newCompletion('2026-10-01'), { note: 'Cold' }],
    ['reminder', 'reminders', reminder, { time: '18:00' }],
  ] as const)(
    'names the transaction that made a %s, and then the last to edit it',
    async (_, name, make, edit) => {
      const path = name === 'completions' ? `trackers/${trackerId}/completions` : name;
      const body = make();
      const appliedTxid = await add(path, body);
      // Again and again, and by another that did nothing.
      for (let tries = 0; tries < 2; tries += 1)
        expect(await replay(path, body)).toEqual({ appliedTxid });
      const edited = await expectTxid(send(`${path}/${body.id}`, edit, 'PATCH'));
      expect(edited).not.toBe(appliedTxid);
      expect(await replay(path, body)).toEqual({ appliedTxid: edited });
    },
  );

  it('names the transaction that put a tag on a tracker', async () => {
    const tag = newTag({ name: 'Garden' });
    await add('tags', tag);
    const path = `trackers/${trackerId}/tags`;
    const first = await add(path, { tagId: tag.id });
    expect(await replay(path, { tagId: tag.id })).toEqual({ appliedTxid: first });
    // Taken off and put on again, it is another assignment.
    await expectTxid(send(`${path}/${tag.id}`, undefined, 'DELETE'));
    expect(await replay(`${path}/${tag.id}`, undefined, 'DELETE')).toEqual({});
    const second = await add(path, { tagId: tag.id });
    expect(await replay(path, { tagId: tag.id })).toEqual({ appliedTxid: second });
  });

  it('names what changed the row with it, such as a tag’s deletion or a new neighbor', async () => {
    const tag = newTag({ name: 'Attic' });
    await add('tags', tag);
    const tracker = newTracker({ primaryTagId: tag.id });
    await add('trackers', tracker);
    const removed = await expectTxid(send(`tags/${tag.id}`, undefined, 'DELETE'));
    expect(await replay('trackers', tracker)).toEqual({ appliedTxid: removed });

    const path = `trackers/${tracker.id}/completions`;
    const later = newCompletion('2026-10-20');
    await add(path, later);
    const backdated = await add(path, newCompletion('2026-10-10'));
    expect(await replay(path, later)).toEqual({ appliedTxid: backdated });
  });

  it('names the transaction that undid a Bounce, however often it is undone', async () => {
    const path = `trackers/${trackerId}/completions`;
    const body = newCompletion('2026-11-01');
    await add(path, body);
    const appliedTxid = await expectTxid(send(`${path}/${body.id}`, undefined, 'DELETE'));
    for (let tries = 0; tries < 2; tries += 1)
      expect(await replay(`${path}/${body.id}`, undefined, 'DELETE')).toEqual({ appliedTxid });
    // The Bounce itself is there no more.
    expect(await replay(path, body)).toEqual({});
  });

  it('names none for a Bounce that was undone before it arrived, which never streamed', async () => {
    const path = `trackers/${trackerId}/completions`;
    const body = newCompletion('2026-11-02');
    for (let tries = 0; tries < 2; tries += 1)
      expect(await replay(`${path}/${body.id}`, undefined, 'DELETE')).toEqual({});
    expect(await replay(path, body)).toEqual({});
  });

  it('names none for a row that is gone', async () => {
    const tag = newTag({ name: 'Cellar' });
    const own = reminder();
    await add('tags', tag);
    await add('reminders', own);
    for (const path of [`tags/${tag.id}`, `reminders/${own.id}`]) {
      await expectTxid(send(path, undefined, 'DELETE'));
      expect(await replay(path, undefined, 'DELETE')).toEqual({});
    }
  });

  it('names the transaction of a snooze only while that is what the reminder has', async () => {
    const body = reminder();
    await add('reminders', body);
    const path = `reminders/${body.id}/snooze`;
    const snooze = (hours: number) => ({
      until: new Date(Date.now() + hours * 3_600_000).toISOString(),
      snoozedFor: addDays(day(), 3),
      ringAt: new Date().toISOString(),
    });
    const [early, late] = [snooze(1), snooze(2)];
    const appliedTxid = await expectTxid(send(path, early));
    expect(await replay(path, early)).toEqual({ appliedTxid });
    await expectTxid(send(path, late));
    // Another device has put it off for longer.
    expect(await replay(path, early)).toEqual({});
  });

  it('tells nobody of another home’s rows', async () => {
    const bob = await server.account('UTC');
    const tag = newTag({ name: 'Shed' });
    await add('tags', tag);
    // The same id is a new tag there.
    const bobs = await add('tags', tag, bob);
    expect(await replay('tags', tag, 'POST', bob)).toEqual({ appliedTxid: bobs });
    const undone = newCompletion('2026-11-03');
    const path = `trackers/${trackerId}/completions`;
    await add(path, undone);
    await expectTxid(send(`${path}/${undone.id}`, undefined, 'DELETE'));
    expect(await replay(`${path}/${undone.id}`, undefined, 'DELETE', bob)).toEqual({});
  });
});
