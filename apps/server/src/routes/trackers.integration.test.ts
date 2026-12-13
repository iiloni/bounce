import { randomUUID } from 'node:crypto';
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

const monthly = {
  frequency: 'monthly',
  interval: 1,
  anchor: '2026-01-01',
  startsOn: '2026-11-01',
  earlyDays: null,
  lateDays: null,
  monthDays: [1, 15],
};

// Run inside the worktree stack. Each suite migrates and drops its own empty database.
describe.skipIf(!testPostgres)('trackers and tags against Postgres', { timeout: 30_000 }, () => {
  let server: TestServer;
  let sql: TestServer['sql'];
  let ada: TestAccount;
  let bob: TestAccount;

  const create = (as: TestAccount, path: string, body: unknown) =>
    server.request(path, { body, as });
  const update = (as: TestAccount, path: string, body: unknown) =>
    server.request(path, { method: 'PATCH', body, as });
  const remove = (as: TestAccount, path: string) => server.request(path, { method: 'DELETE', as });

  const row = async (as: TestAccount, table: string, id: string) =>
    (await sql`SELECT *, xmin::text FROM ${sql(table)} WHERE home_id=${as.homeId} AND id=${id}`)[0];
  const all = (table: string) => sql`SELECT *, xmin::text FROM ${sql(table)} ORDER BY 1, 2, 3`;
  const everything = () =>
    Promise.all(
      ['tags', 'trackers', 'tracker_tags', 'completions', 'completion_tombstones'].map(all),
    );

  async function tracker(as: TestAccount, changes: Record<string, unknown> = {}) {
    const values = newTracker(changes);
    await expectTxid(create(as, 'trackers', values), 201);
    return values;
  }
  async function tag(as: TestAccount, changes: Record<string, unknown> = {}) {
    const values = newTag(changes);
    await expectTxid(create(as, 'tags', values), 201);
    return values;
  }
  const setTag = (as: TestAccount, trackerId: string, tagId: string) =>
    create(as, `trackers/${trackerId}/tags`, { tagId });
  const tagsOf = async (as: TestAccount, trackerId: string) =>
    (
      await sql`SELECT tag_id FROM tracker_tags
        WHERE home_id=${as.homeId} AND tracker_id=${trackerId} ORDER BY tag_id`
    ).map(({ tag_id }) => tag_id as string);

  /** Deletes a tracker and removes it for good. */
  async function removeForGood(as: TestAccount, id: string) {
    await expectTxid(update(as, `trackers/${id}`, { deleted: true }));
    expect(await expectTxid(remove(as, `trackers/${id}`))).not.toBeNull();
  }

  beforeAll(async () => {
    server = await startTestServer('trackers');
    ({ sql } = server);
    ada = await server.account('Asia/Kathmandu');
    bob = await server.account('Pacific/Chatham');
  }, 60_000);
  afterAll(() => server?.stop());

  describe.each([
    ['tags', newTag, 'Renamed'],
    ['trackers', newTracker, 'Renamed'],
  ] as const)('%s', (table, make, name) => {
    it('are created once, in the account’s own home, by a named transaction', async () => {
      const body = make({
        name: '  Car \u0000',
        homeId: bob.homeId,
        home_id: bob.homeId,
        createdAt: '2001-01-01T00:00:00.000Z',
        deletedAt: '2001-01-01T00:00:00.000Z',
      });
      const txid = await expectTxid(create(ada, table, body), 201);
      const stored = await row(ada, table, body.id);
      expect(stored).toMatchObject({ name: 'Car', home_id: ada.homeId, xmin: String(txid) });
      expect(stored!.created_at).not.toMatch(/^2001/);
      expect(stored!.deleted_at ?? null).toBeNull();
      expect(await row(bob, table, body.id)).toBeUndefined();

      await expectTxid(update(ada, `${table}/${body.id}`, { name }));
      expect(await expectTxid(create(ada, table, body))).toBeNull();
      expect(await row(ada, table, body.id)).toMatchObject({ name });
      // Twice at once, as a retry overlapping a slow first try.
      const twice = make();
      const both = await Promise.all([create(ada, table, twice), create(ada, table, twice)]);
      expect(both.map(({ status }) => status).sort()).toEqual([200, 201]);
    });

    it('name the transaction of an edit that changes nothing, which still syncs', async () => {
      const body = make();
      await expectTxid(create(ada, table, body), 201);
      const before = await row(ada, table, body.id);
      const txid = await expectTxid(update(ada, `${table}/${body.id}`, { name: body.name }));
      const after = await row(ada, table, body.id);
      expect(String(txid)).toBe(after!.xmin);
      expect(after!.updated_at).not.toBe(before!.updated_at);
    });

    it('answer an id of another home, or of none, as if it did not exist', async () => {
      const body = make({ name: 'Ada’s' });
      await expectTxid(create(ada, table, body), 201);
      const before = await everything();
      for (const id of [body.id, uuidv7()]) {
        const path = `${table}/${id}?homeId=${ada.homeId}`;
        const headers = { Cookie: ada.cookie, 'X-Home-Id': ada.homeId };
        const edited = await server.request(path, {
          method: 'PATCH',
          body: { name: 'Bob’s' },
          as: bob,
          headers,
        });
        expect(edited.status).toBe(404);
        expect(await edited.json()).toEqual({ error: expect.any(String) });
        const deleted = server.request(path, { method: 'DELETE', as: bob, headers });
        expect(await expectTxid(deleted)).toBeNull();
      }
      expect(await everything()).toEqual(before);
      // The same id in another home is another row, not a conflict that would show it.
      await expectTxid(create(bob, table, { ...body, name: 'Bob’s' }), 201);
      await expectTxid(update(bob, `${table}/${body.id}`, { name: 'Changed' }));
      expect(await row(ada, table, body.id)).toMatchObject({ name: 'Ada’s' });
      expect(await row(bob, table, body.id)).toMatchObject({ name: 'Changed' });
    });

    it('take an id in any case for the same one', async () => {
      const body = make();
      await expectTxid(create(ada, table, { ...body, id: body.id.toUpperCase() }), 201);
      expect(await expectTxid(create(ada, table, body))).toBeNull();
      await expectTxid(update(ada, `${table}/${body.id.toUpperCase()}`, { name }));
      expect(await row(ada, table, body.id)).toMatchObject({ name });
    });
  });

  it('a tag is deleted once, and its trackers stay', async () => {
    const upstairs = await tag(ada);
    const garden = await tag(ada);
    const sheets = await tracker(ada);
    for (const { id } of [upstairs, garden]) await expectTxid(setTag(ada, sheets.id, id), 201);
    expect(await expectTxid(remove(ada, `tags/${upstairs.id}`))).not.toBeNull();
    expect(await expectTxid(remove(ada, `tags/${upstairs.id}`))).toBeNull();
    expect(await row(ada, 'trackers', sheets.id)).toBeDefined();
    expect(await tagsOf(ada, sheets.id)).toEqual([garden.id]);
    expect((await update(ada, `tags/${upstairs.id}`, { name: 'Late' })).status).toBe(404);
  });

  describe('a tracker’s fields', () => {
    const notes = [
      { type: 'paragraph', content: [{ type: 'text', text: 'Part 41\u0000B \ud800' }] },
    ];

    it('are stored as they were sent, and read back as JSON', async () => {
      const kitchen = await tag(ada);
      const body = await tracker(ada, {
        notes,
        primaryTagId: kitchen.id,
        scheduleType: 'fixed_calendar',
        schedule: monthly,
        leadDays: 5,
        escalation: 'steep',
        priority: 'high',
        durationMinutes: 20,
        energy: 'low',
      });
      const stored = await row(ada, 'trackers', body.id);
      expect(stored).toMatchObject({
        primary_tag_id: kitchen.id,
        schedule_type: 'fixed_calendar',
        schedule: monthly,
        lead_days: 5,
        escalation: 'steep',
        priority: 'high',
        duration_minutes: 20,
        energy: 'low',
        deleted_at: null,
        // Postgres takes neither a NUL nor half a surrogate pair in JSON.
        notes: [{ type: 'paragraph', content: [{ type: 'text', text: 'Part 41B �' }] }],
      });
      const [types] =
        await sql`SELECT jsonb_typeof(schedule) AS schedule, jsonb_typeof(notes) AS notes
        FROM trackers WHERE home_id=${ada.homeId} AND id=${body.id}`;
      expect(types).toEqual({ schedule: 'object', notes: 'array' });
    });

    it('keep two devices’ edits of different fields, and the last of the same one', async () => {
      const { id } = await tracker(ada);
      const path = `trackers/${id}`;
      await expectTxid(update(ada, path, { name: 'Phone', energy: 'high' }));
      await expectTxid(update(ada, path, { priority: 'low' }));
      await expectTxid(update(ada, path, { leadDays: 3 }));
      await expectTxid(update(ada, path, { name: 'Laptop' }));
      await expectTxid(update(ada, path, { energy: null }));
      expect(await row(ada, 'trackers', id)).toMatchObject({
        name: 'Laptop',
        priority: 'low',
        lead_days: 3,
        energy: null,
        escalation: 'standard',
      });
    });

    it('never combine two devices’ schedules into one that is neither', async () => {
      const { id } = await tracker(ada);
      const path = `trackers/${id}`;
      const calendar = { scheduleType: 'fixed_calendar', schedule: monthly };
      const relative = { scheduleType: 'relative', schedule: { every: 3, unit: 'month' } };
      await expectTxid(update(ada, path, calendar));
      // Made offline when it was still a bounce timer.
      await expectTxid(update(ada, path, relative));
      expect(await row(ada, 'trackers', id)).toMatchObject({
        schedule_type: 'relative',
        schedule: relative.schedule,
      });
      await Promise.all([update(ada, path, calendar), update(ada, path, relative)]);
      const { schedule_type, schedule } = (await row(ada, 'trackers', id))!;
      expect([calendar, relative]).toContainEqual({ scheduleType: schedule_type, schedule });
    });

    it.each([
      [{}],
      [{ id: uuidv7() }],
      [{ homeId: uuidv7() }],
      [{ name: '' }],
      [{ name: 'x'.repeat(201) }],
      [{ deletedAt: '2026-01-01T00:00:00.000Z' }],
      [{ deleted: 'yes' }],
      [{ createdAt: '2026-01-01T00:00:00.000Z' }],
      [{ notes: 'text' }],
      [{ primaryTagId: 'kitchen' }],
      [{ leadDays: 0 }],
      [{ durationMinutes: 1441 }],
      [{ energy: 'extreme' }],
      [{ priority: null }],
      [{ escalation: 'urgent' }],
      // One field: neither half alone, nor two halves that do not go together.
      [{ scheduleType: 'relative' }],
      [{ schedule: { every: 2, unit: 'day' } }],
      [{ name: 'Fine', schedule: { every: 2, unit: 'day' } }],
      [{ scheduleType: 'relative', schedule: monthly }],
      [{ scheduleType: 'fixed_calendar', schedule: { every: 2, unit: 'day' } }],
      [{ scheduleType: 'rolling_frequency', schedule: { every: 2, unit: 'day' } }],
      [{ scheduleType: 'relative', schedule: { every: 0, unit: 'day' } }],
      [{ scheduleType: 'fixed_calendar', schedule: { ...monthly, weekdays: [1] } }],
    ])('refuse the update %j, changing nothing', async (changes) => {
      const { id } = await tracker(ada);
      const before = await all('trackers');
      expect((await update(ada, `trackers/${id}`, changes)).status).toBe(400);
      expect(await all('trackers')).toEqual(before);
    });

    it.each([
      [{ scheduleType: 'fixed_calendar' }],
      [{ schedule: undefined }],
      [{ id: 'sheets' }],
      [{ priority: undefined }],
    ])('refuse the create %j', async (changes) => {
      expect((await create(ada, 'trackers', newTracker(changes))).status).toBe(400);
    });
  });

  describe('tag trees', () => {
    it('serializes competing colors and opposing moves within a home', async () => {
      const left = newTag({ color: 'amber' });
      const right = newTag({ color: 'amber' });
      const colors = await Promise.all([left, right].map((body) => create(ada, 'tags', body)));
      expect(colors.map((reply) => reply.status).sort()).toEqual([201, 409]);
      expect(await colors.find((reply) => reply.status === 409)!.json()).toEqual({
        error: 'That color is already linked to another tag',
      });
      await tag(bob, { color: 'amber' });

      const a = await tag(ada);
      const b = await tag(ada);
      const moves = await Promise.all([
        update(ada, `tags/${a.id}`, { parentId: b.id }),
        update(ada, `tags/${b.id}`, { parentId: a.id }),
      ]);
      expect(moves.map((reply) => reply.status).sort()).toEqual([200, 409]);
    });

    it('validates the resulting row under the tree lock and scopes parents to the home', async () => {
      const root = await tag(ada, { color: 'blue', icon: 'house' });
      const parent = await tag(ada);
      const foreign = await tag(bob);
      const path = `tags/${root.id}`;
      for (const patch of [
        { parentId: parent.id },
        { parentId: parent.id, color: null },
        { parentId: foreign.id, color: null, icon: null },
      ]) {
        expect((await update(ada, path, patch)).status).toBe(409);
      }
      await expectTxid(update(ada, path, { parentId: parent.id, color: null, icon: null }));
      expect(await row(ada, 'tags', root.id)).toMatchObject({
        parent_id: parent.id,
        position: null,
      });
      await expectTxid(update(ada, path, { position: 'a1' }));
      expect(await row(ada, 'tags', root.id)).toMatchObject({ position: 'a1' });
      expect((await update(ada, path, { icon: 'car' })).status).toBe(409);
    });

    it('deletes a branch and both kinds of assignment without deleting trackers', async () => {
      const root = await tag(ada);
      const child = await tag(ada, { parentId: root.id });
      const leaf = await tag(ada, { parentId: child.id });
      const kept = await tracker(ada, { primaryTagId: leaf.id });
      const archived = await tracker(ada, { primaryTagId: child.id });
      for (const tagId of [root.id, child.id, leaf.id])
        await expectTxid(setTag(ada, kept.id, tagId), 201);
      await expectTxid(update(ada, `trackers/${archived.id}`, { deleted: true }));
      await expectTxid(remove(ada, `tags/${child.id}`));
      for (const id of [child.id, leaf.id]) expect(await row(ada, 'tags', id)).toBeUndefined();
      for (const id of [kept.id, archived.id])
        expect(await row(ada, 'trackers', id)).toMatchObject({ primary_tag_id: null });
      expect(await tagsOf(ada, kept.id)).toEqual([root.id]);
      expect(await expectTxid(remove(ada, `tags/${child.id}`))).toBeNull();
    });
  });

  describe('a primary tag', () => {
    it('that is deleted leaves its trackers without one, deleted ones too', async () => {
      const [kitchen, other] = [await tag(ada), await tag(ada)];
      const kept = await tracker(ada, { primaryTagId: kitchen.id });
      const deleted = await tracker(ada, { primaryTagId: kitchen.id });
      const elsewhere = await tracker(ada, { primaryTagId: other.id });
      await expectTxid(update(ada, `trackers/${deleted.id}`, { deleted: true }));
      const before = await row(ada, 'trackers', kept.id);
      // Another home has a primary tag, and a tracker in it, of the same ids.
      await tag(bob, { id: kitchen.id });
      await tracker(bob, { id: kept.id, primaryTagId: kitchen.id });

      const txid = await expectTxid(remove(ada, `tags/${kitchen.id}`));
      for (const { id } of [kept, deleted]) {
        const after = await row(ada, 'trackers', id);
        expect(after).toMatchObject({ primary_tag_id: null, xmin: String(txid) });
      }
      expect((await row(ada, 'trackers', deleted.id))!.deleted_at).not.toBeNull();
      expect((await row(ada, 'trackers', kept.id))!.updated_at).not.toBe(before!.updated_at);
      expect(await row(ada, 'trackers', elsewhere.id)).toMatchObject({ primary_tag_id: other.id });
      expect(await row(bob, 'trackers', kept.id)).toMatchObject({ primary_tag_id: kitchen.id });
      expect(await expectTxid(remove(ada, `tags/${kitchen.id}`))).toBeNull();
    });

    it('that is gone, or another home’s, is stored as none', async () => {
      const gone = await tag(ada);
      const bobs = await tag(bob);
      await expectTxid(remove(ada, `tags/${gone.id}`));
      for (const primaryTagId of [gone.id, bobs.id, randomUUID()]) {
        const { id } = await tracker(ada, { primaryTagId });
        expect(await row(ada, 'trackers', id)).toMatchObject({ primary_tag_id: null });
        const own = await tag(ada);
        await expectTxid(update(ada, `trackers/${id}`, { primaryTagId: own.id }));
        expect(await row(ada, 'trackers', id)).toMatchObject({ primary_tag_id: own.id });
        await expectTxid(update(ada, `trackers/${id}`, { primaryTagId, name: 'Kept' }));
        expect(await row(ada, 'trackers', id)).toMatchObject({
          primary_tag_id: null,
          name: 'Kept',
        });
      }
    });

    it('is never named once it is gone, by a write that races its delete', async () => {
      for (let round = 0; round < 15; round += 1) {
        const { id: primaryTagId } = await tag(ada);
        const before = await tracker(ada);
        const placed = await tracker(ada, { primaryTagId });
        const made = newTracker({ primaryTagId });
        const answers = await Promise.all([
          create(ada, 'trackers', made),
          update(ada, `trackers/${before.id}`, { primaryTagId }),
          remove(ada, `tags/${primaryTagId}`),
          update(ada, `trackers/${placed.id}`, { primaryTagId, name: 'Renamed' }),
        ]);
        expect(answers.map(({ status }) => status)).toEqual([201, 200, 200, 200]);
        for (const { id } of [made, before, placed]) {
          expect(await row(ada, 'trackers', id)).toMatchObject({ primary_tag_id: null });
        }
      }
    });
  });

  describe('a tracker’s tags', () => {
    it('are added and removed once, whatever becomes of the others', async () => {
      const { id } = await tracker(ada);
      const tags = [await tag(ada), await tag(ada), await tag(ada)];
      const answers = await Promise.all(tags.map((each) => setTag(ada, id, each.id)));
      expect(answers.map(({ status }) => status)).toEqual([201, 201, 201]);
      expect(await expectTxid(setTag(ada, id, tags[0]!.id))).toBeNull();
      const twice = await tag(ada);
      const both = await Promise.all([setTag(ada, id, twice.id), setTag(ada, id, twice.id)]);
      expect(both.map(({ status }) => status).sort()).toEqual([200, 201]);
      const path = `trackers/${id}/tags/${tags[1]!.id}`;
      expect(await expectTxid(remove(ada, path))).not.toBeNull();
      expect(await expectTxid(remove(ada, path))).toBeNull();
      expect(await tagsOf(ada, id)).toEqual([tags[0]!.id, tags[2]!.id, twice.id].sort());
    });

    it('are only ever the home’s own, on its own trackers', async () => {
      const [adas, bobs] = [await tracker(ada), await tracker(bob)];
      const [adasTag, bobsTag] = [await tag(ada), await tag(bob)];
      await expectTxid(setTag(bob, bobs.id, bobsTag.id), 201);
      const before = await everything();
      for (const [trackerId, tagId, error] of [
        [adas.id, bobsTag.id, 'Tag not found'],
        [adas.id, randomUUID(), 'Tag not found'],
        [bobs.id, adasTag.id, 'Tracker not found'],
        [bobs.id, bobsTag.id, 'Tracker not found'],
        [randomUUID(), adasTag.id, 'Tracker not found'],
      ] as const) {
        const answer = await setTag(ada, trackerId, tagId);
        expect(answer.status).toBe(404);
        expect(await answer.json()).toEqual({ error });
      }
      const path = `trackers/${bobs.id}/tags/${bobsTag.id}`;
      expect(await expectTxid(remove(ada, path))).toBeNull();
      expect(await everything()).toEqual(before);
    });

    it('do not outlive a tag that is deleted as they are added', async () => {
      const { id } = await tracker(ada);
      for (let round = 0; round < 15; round += 1) {
        const { id: tagId } = await tag(ada);
        const [added, removed] = await Promise.all([
          setTag(ada, id, tagId),
          remove(ada, `tags/${tagId}`),
        ]);
        expect([201, 404]).toContain(added.status);
        expect(removed.status).toBe(200);
        expect(await tagsOf(ada, id)).toEqual([]);
      }
    });
  });

  describe('deleting a tracker', () => {
    it('keeps everything it has, and restoring brings it back', async () => {
      const { id: tagId } = await tag(ada);
      const { id } = await tracker(ada);
      await expectTxid(setTag(ada, id, tagId), 201);
      const completion = newCompletion('2026-11-01');
      await expectTxid(create(ada, `trackers/${id}/completions`, completion), 201);

      await expectTxid(update(ada, `trackers/${id}`, { deleted: true }));
      const deleted = await row(ada, 'trackers', id);
      expect(deleted!.deleted_at).not.toBeNull();
      // Again, as a replay does: when it was deleted does not move.
      await expectTxid(update(ada, `trackers/${id}`, { deleted: true }));
      expect((await row(ada, 'trackers', id))!.deleted_at).toBe(deleted!.deleted_at);
      // An edit made elsewhere still lands.
      await expectTxid(update(ada, `trackers/${id}`, { name: 'Edited' }));
      expect(await tagsOf(ada, id)).toEqual([tagId]);
      expect(await row(ada, 'completions', completion.id)).toBeDefined();

      await expectTxid(update(ada, `trackers/${id}`, { deleted: false }));
      await expectTxid(update(ada, `trackers/${id}`, { deleted: false }));
      expect(await row(ada, 'trackers', id)).toMatchObject({ deleted_at: null, name: 'Edited' });
    });

    it('for good takes its completions and tags, and nothing of another home', async () => {
      const { id: tagId } = await tag(ada);
      const { id } = await tracker(ada);
      const completion = newCompletion('2026-11-01');
      const undone = newCompletion('2026-11-02');
      for (const as of [ada, bob]) {
        if (as === bob) {
          await tracker(bob, { id });
          await tag(bob, { id: tagId });
        }
        await expectTxid(setTag(as, id, tagId), 201);
        for (const each of [completion, undone]) {
          await expectTxid(create(as, `trackers/${id}/completions`, each), 201);
        }
      }
      await expectTxid(remove(ada, `trackers/${id}/completions/${undone.id}`));
      await removeForGood(ada, id);
      expect(await row(ada, 'trackers', id)).toBeUndefined();
      expect(await row(ada, 'completions', completion.id)).toBeUndefined();
      expect(await tagsOf(ada, id)).toEqual([]);
      expect(await row(ada, 'tags', tagId)).toBeDefined();
      // Kept, so that what was undone stays undone.
      expect(await row(ada, 'completion_tombstones', undone.id)).toBeDefined();
      expect(await row(bob, 'completions', completion.id)).toBeDefined();
      expect(await tagsOf(bob, id)).toEqual([tagId]);
    });

    it('for good does nothing to one that is not deleted, or is gone', async () => {
      const { id } = await tracker(ada);
      const before = await everything();
      expect(await expectTxid(remove(ada, `trackers/${id}`))).toBeNull();
      expect(await everything()).toEqual(before);
      // Restored on another device before this one's removal arrived.
      await expectTxid(update(ada, `trackers/${id}`, { deleted: true }));
      await expectTxid(update(ada, `trackers/${id}`, { deleted: false }));
      expect(await expectTxid(remove(ada, `trackers/${id}`))).toBeNull();
      expect(await row(ada, 'trackers', id)).toBeDefined();
      await removeForGood(ada, id);
      expect(await expectTxid(remove(ada, `trackers/${id}`))).toBeNull();
    });

    it('for good refuses what still arrives for it, but for what is gone as it wanted', async () => {
      const { id } = await tracker(ada);
      const { id: tagId } = await tag(ada);
      const completion = newCompletion('2026-11-01');
      await expectTxid(create(ada, `trackers/${id}/completions`, completion), 201);
      await removeForGood(ada, id);
      const path = `trackers/${id}`;
      for (const answer of [
        await update(ada, path, { name: 'Late' }),
        await update(ada, path, { deleted: false }),
        await setTag(ada, id, tagId),
        await create(ada, `${path}/completions`, newCompletion('2026-11-02')),
        await create(ada, `${path}/completions`, completion),
        await update(ada, `${path}/completions/${completion.id}`, { note: 'Late' }),
      ]) {
        expect(answer.status).toBe(404);
      }
      expect(await expectTxid(remove(ada, `${path}/tags/${tagId}`))).toBeNull();
      expect(await expectTxid(remove(ada, `${path}/completions/${completion.id}`))).toBeNull();
    });

    it('for good is undone by a replay of its create, which brings none of its history', async () => {
      const body = await tracker(ada);
      const path = `trackers/${body.id}/completions`;
      const kept = newCompletion('2026-11-01');
      const undone = newCompletion('2026-11-02');
      for (const each of [kept, undone]) await expectTxid(create(ada, path, each), 201);
      await expectTxid(remove(ada, `${path}/${undone.id}`));
      await removeForGood(ada, body.id);
      // It was never sent before the removal, as far as its device knows.
      await expectTxid(create(ada, 'trackers', body), 201);
      expect(await row(ada, 'completions', kept.id)).toBeUndefined();
      expect(await expectTxid(create(ada, path, undone))).toBeNull();
      expect(await row(ada, 'completions', undone.id)).toBeUndefined();
    });
  });
});
