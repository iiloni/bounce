import { API_PROTOCOL_HEADER } from '@bounce/shared';
import { uuidv7 } from 'uuidv7';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  newCategory as category,
  expectTxid,
  newCompletion,
  newTag,
  newTracker,
  type RequestOptions,
  startTestServer,
  type TestAccount,
  type TestServer,
  testPostgres,
} from '../testing/server';

// Run inside the worktree stack. Each suite migrates and drops its own empty database.
describe.skipIf(!testPostgres)('synced tables against Postgres', { timeout: 30_000 }, () => {
  let server: TestServer;
  let sql: TestServer['sql'];
  let shapes: TestServer['shapes'];
  let ada: TestAccount;
  let bob: TestAccount;

  const request: TestServer['request'] = (path, options) => server.request(path, options);
  const account = (zone: string) => server.account(zone);
  const create = (as: TestAccount, body: unknown) => request('categories', { body, as });
  const update = (as: TestAccount, id: string, body: unknown) =>
    request(`categories/${id}`, { method: 'PATCH', body, as });
  const remove = (as: TestAccount, id: string) =>
    request(`categories/${id}`, { method: 'DELETE', as });

  /** A row in every synced table, for an account. */
  async function fill(as: TestAccount) {
    const own = { category: category(), tag: newTag(), completion: newCompletion('2026-11-01') };
    const tracker = newTracker({ categoryId: own.category.id });
    await expectTxid(create(as, own.category), 201);
    await expectTxid(request('tags', { body: own.tag, as }), 201);
    await expectTxid(request('trackers', { body: tracker, as }), 201);
    const under = `trackers/${tracker.id}`;
    await expectTxid(request(`${under}/tags`, { body: { tagId: own.tag.id }, as }), 201);
    await expectTxid(request(`${under}/completions`, { body: own.completion, as }), 201);
    const reminder = {
      id: uuidv7(),
      trackerId: tracker.id,
      kind: 'due',
      daysBefore: 1,
      time: '09:00',
      repeatDaily: false,
    };
    await expectTxid(request('reminders', { body: reminder, as }), 201);
    await expectTxid(request('user-settings', { method: 'PATCH', body: { sound: false }, as }));
    return { ...own, tracker, reminder };
  }

  const rows = () => sql`SELECT *, xmin::text FROM categories ORDER BY home_id, id`;
  const row = async (as: TestAccount, id: string) =>
    (await sql`SELECT * FROM categories WHERE home_id=${as.homeId} AND id=${id}`)[0];

  beforeAll(async () => {
    server = await startTestServer('sync');
    ({ sql, shapes } = server);
    ada = await account('Asia/Kathmandu');
    bob = await account('Pacific/Chatham');
  }, 60_000);
  afterEach(() => vi.restoreAllMocks());
  afterAll(() => server?.stop());

  describe('category writes', () => {
    it('create a row in the account’s own home and name its transaction', async () => {
      const body = category({ name: '  Car \u0000', color: 'teal', icon: 'car-front' });
      const txid = await expectTxid(await create(ada, body), 201);
      const stored = (await rows()).find(({ id }) => id === body.id)!;
      expect(stored).toMatchObject({
        home_id: ada.homeId,
        name: 'Car',
        color: 'teal',
        icon: 'car-front',
        position: 'a0',
      });
      expect(String(txid)).toBe(stored.xmin);
    });

    it('take no home or time from the request', async () => {
      const body = category({
        homeId: bob.homeId,
        home_id: bob.homeId,
        userId: bob.id,
        createdAt: '2001-01-01T00:00:00.000Z',
        updatedAt: '2001-01-01T00:00:00.000Z',
      });
      await expectTxid(await create(ada, body), 201);
      const stored = await row(ada, body.id);
      expect(stored!.created_at).not.toMatch(/^2001/);
      expect(stored!.updated_at).not.toMatch(/^2001/);
      expect(await row(bob, body.id)).toBeUndefined();
    });

    it('make one row of a create that arrives again', async () => {
      const body = category();
      expect(await expectTxid(await create(ada, body), 201)).not.toBeNull();
      await expectTxid(await update(ada, body.id, { name: 'Renamed since' }));
      expect(await expectTxid(await create(ada, body))).toBeNull();
      expect(await row(ada, body.id)).toMatchObject({ name: 'Renamed since' });
      // Twice at once, as a retry overlapping a slow first try.
      const twice = category();
      const both = await Promise.all([create(ada, twice), create(ada, twice)]);
      const statuses = both.map(({ status }) => status).sort();
      expect(statuses).toEqual([200, 201]);
    });

    it('keep two devices’ edits of different fields, and the last of the same one', async () => {
      const body = category();
      await create(ada, body);
      await expectTxid(await update(ada, body.id, { name: 'Phone' }));
      await expectTxid(await update(ada, body.id, { color: 'red' }));
      await expectTxid(await update(ada, body.id, { position: 'a1' }));
      expect(await row(ada, body.id)).toMatchObject({
        name: 'Phone',
        color: 'red',
        position: 'a1',
      });
      await expectTxid(await update(ada, body.id, { name: 'Laptop' }));
      expect(await row(ada, body.id)).toMatchObject({ name: 'Laptop', color: 'red' });
      await expectTxid(await update(ada, body.id, { color: null }));
      expect(await row(ada, body.id)).toMatchObject({ name: 'Laptop', color: null });
    });

    it('name the transaction of an edit that changes nothing, which still syncs', async () => {
      const body = category();
      await create(ada, body);
      const before = await row(ada, body.id);
      expect(await expectTxid(await update(ada, body.id, { name: body.name }))).not.toBeNull();
      const after = await row(ada, body.id);
      expect(after!.updated_at).not.toBe(before!.updated_at);
    });

    it.each([
      [{}],
      [{ id: uuidv7() }],
      [{ homeId: uuidv7() }],
      [{ name: 'Fine', home_id: uuidv7() }],
      [{ createdAt: '2001-01-01T00:00:00.000Z' }],
      [{ name: '' }],
      [{ name: 'x'.repeat(101) }],
      [{ color: 'chartreuse' }],
      [{ position: "a0' OR 1=1" }],
    ])('refuse the update %j, changing nothing', async (changes) => {
      const body = category();
      await create(ada, body);
      const before = await rows();
      expect((await update(ada, body.id, changes)).status).toBe(400);
      expect(await rows()).toEqual(before);
    });

    it('delete once, and answer a delete that arrives again', async () => {
      const body = category();
      await create(ada, body);
      expect(await expectTxid(await remove(ada, body.id))).not.toBeNull();
      expect(await row(ada, body.id)).toBeUndefined();
      expect(await expectTxid(await remove(ada, body.id))).toBeNull();
      expect((await update(ada, body.id, { name: 'Late' })).status).toBe(404);
    });
  });

  describe('home writes', () => {
    it('change the zone of the account’s own home', async () => {
      const before = await sql`SELECT * FROM homes WHERE id=${bob.homeId}`;
      const txid = await expectTxid(
        await request(`home?homeId=${bob.homeId}&id=${bob.homeId}`, {
          method: 'PATCH',
          body: { timeZone: 'America/St_Johns' },
          as: ada,
          headers: { Cookie: bob.cookie, 'X-Home-Id': bob.homeId },
        }),
      );
      const [home] = await sql`SELECT *, xmin::text FROM homes WHERE id=${ada.homeId}`;
      expect(home).toMatchObject({ time_zone: 'America/St_Johns', xmin: String(txid) });
      expect(await sql`SELECT * FROM homes WHERE id=${bob.homeId}`).toEqual(before);
    });

    it.each([
      [{}],
      [{ timeZone: 'Mars/Olympus' }],
      [{ timeZone: '' }],
      [{ timeZone: 'UTC', id: uuidv7() }],
      [{ timeZone: 'UTC', createdAt: '2001-01-01T00:00:00.000Z' }],
    ])('refuse %j, changing nothing', async (body) => {
      const before = await sql`SELECT * FROM homes ORDER BY id`;
      expect((await request('home', { method: 'PATCH', body, as: ada })).status).toBe(400);
      expect(await sql`SELECT * FROM homes ORDER BY id`).toEqual(before);
    });
  });

  describe('isolation', () => {
    it('answers an id of another home as if it did not exist', async () => {
      const body = category({ name: 'Ada’s' });
      await create(ada, body);
      const before = await rows();
      // Whatever the request says about whose it is, and whether the browser's cookie is Ada's.
      const claims: Record<string, string>[] = [
        {},
        { Cookie: ada.cookie },
        { 'X-Home-Id': ada.homeId },
      ];
      for (const headers of claims) {
        const options = { as: bob, headers };
        const taken = `categories/${body.id}?homeId=${ada.homeId}&userId=${ada.id}`;
        const nobodys = `categories/${uuidv7()}`;
        for (const [method, changes] of [
          ['PATCH', { name: 'Bob’s' }],
          ['DELETE', undefined],
        ] as const) {
          const theirs = await request(taken, { method, body: changes, ...options });
          const unknown = await request(nobodys, { method, body: changes, ...options });
          expect(theirs.status).toBe(unknown.status);
          expect(await theirs.text()).toBe(await unknown.text());
        }
      }
      expect(await rows()).toEqual(before);

      // The same id in another home is another category, not a conflict that would show it.
      expect(await expectTxid(await create(bob, { ...body, name: 'Bob’s' }), 201)).not.toBeNull();
      expect(await row(ada, body.id)).toMatchObject({ name: 'Ada’s' });
      await expectTxid(await update(bob, body.id, { name: 'Changed' }));
      await expectTxid(await remove(bob, body.id));
      expect(await row(ada, body.id)).toMatchObject({ name: 'Ada’s' });
    });

    it('refuses every write without a session, a home or the protocol', async () => {
      const body = category();
      await create(ada, body);
      const adas = await fill(ada);
      const under = `trackers/${adas.tracker.id}`;
      const completion = `${under}/completions/${adas.completion.id}`;
      const writes: [string, string, unknown][] = [
        ['POST', 'categories', category()],
        ['PATCH', `categories/${body.id}`, { name: 'No' }],
        ['DELETE', `categories/${body.id}`, undefined],
        ['PATCH', 'home', { timeZone: 'UTC' }],
        ['POST', 'tags', newTag()],
        ['PATCH', `tags/${adas.tag.id}`, { name: 'No' }],
        ['DELETE', `tags/${adas.tag.id}`, undefined],
        ['POST', 'trackers', newTracker()],
        ['PATCH', under, { deleted: true }],
        ['DELETE', under, undefined],
        ['POST', `${under}/tags`, { tagId: adas.tag.id }],
        ['DELETE', `${under}/tags/${adas.tag.id}`, undefined],
        ['POST', `${under}/completions`, newCompletion('2026-11-02')],
        ['PATCH', completion, { note: 'No' }],
        ['DELETE', completion, undefined],
        ['POST', 'reminders', { ...adas.reminder, id: uuidv7() }],
        ['PATCH', `reminders/${adas.reminder.id}`, { time: '10:00' }],
        ['DELETE', `reminders/${adas.reminder.id}`, undefined],
        ['PATCH', 'user-settings', { sound: true }],
      ];
      const everything = async () =>
        Promise.all(
          [...Object.values(shapes).map(({ table }) => table), 'completion_tombstones'].map(
            (table) => sql`SELECT *, xmin::text FROM ${sql(table)} ORDER BY 1, 2, 3`,
          ),
        );
      const homeless = await account('UTC');
      await sql`DELETE FROM home_members WHERE user_id=${homeless.id}`;
      const before = await everything();
      for (const [method, path, changes] of writes) {
        const write = (options: RequestOptions) =>
          request(path, { method, body: changes, ...options });
        expect((await write({})).status, path).toBe(401);
        expect((await write({ headers: { Authorization: 'Bearer nothing' } })).status).toBe(401);
        // A user's own settings need no home.
        if (path !== 'user-settings') expect((await write({ as: homeless })).status).toBe(404);
        const outdated = { [API_PROTOCOL_HEADER]: '2' };
        expect((await write({ as: ada, headers: outdated })).status).toBe(426);
      }
      expect(await everything()).toEqual(before);
    });

    it('deletes an account’s rows with its home, and nobody else’s', async () => {
      const leaving = await account('UTC');
      // A user's settings belong to no home, and go with the user (userSettings.integration).
      const tables = [
        ...Object.values(shapes)
          .map(({ table }) => table)
          .filter((table) => table !== 'user_settings'),
        'completion_tombstones',
      ];
      const count = async (as: TestAccount, table: string) => {
        const key = table === 'homes' ? 'id' : 'home_id';
        return (await sql`SELECT * FROM ${sql(table)} WHERE ${sql(key)}=${as.homeId}`).length;
      };
      for (const as of [leaving, ada]) {
        const { tracker } = await fill(as);
        const path = `trackers/${tracker.id}/completions/${uuidv7()}`;
        await expectTxid(request(path, { method: 'DELETE', as }));
        for (const table of tables) expect(await count(as, table), table).toBeGreaterThan(0);
      }
      await sql`DELETE FROM homes WHERE id=${leaving.homeId}`;
      for (const table of tables) {
        expect(await count(leaving, table), table).toBe(0);
        expect(await count(ada, table), table).toBeGreaterThan(0);
      }
    });
  });

  describe('shapes', () => {
    /** Answers for Electric and records what the server asked it. */
    function electric(body = '[]') {
      const asked: URL[] = [];
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        asked.push(new URL(String(input)));
        return new Response(body, {
          headers: {
            'cache-control': 'public, max-age=604800, s-maxage=3600',
            'electric-handle': 'handle',
            'content-encoding': 'gzip',
          },
        });
      });
      return asked;
    }

    it('select only the rows of the user’s own homes', async () => {
      // `home_id` and `id` belong to a home, whatever table a shape reads.
      await fill(ada);
      await fill(bob);
      for (const [name, shape] of Object.entries(shapes)) {
        // A user's settings are their own, and in no home.
        const own = shape.table === 'user_settings';
        const key = own ? 'user_id' : shape.columns.includes('home_id') ? 'home_id' : 'id';
        for (const user of [ada, bob]) {
          const read = await sql.unsafe(
            `SELECT ${shape.columns.join(', ')} FROM ${shape.table} WHERE ${shape.where}`,
            [user.id],
          );
          expect(read.length, name).toBeGreaterThan(0);
          expect(new Set(read.map((found) => found[key])), name).toEqual(
            new Set([own ? user.id : user.homeId]),
          );
        }
        const none = await sql.unsafe(`SELECT * FROM ${shape.table} WHERE ${shape.where}`, [
          'nobody',
        ]);
        expect(none, name).toHaveLength(0);
      }
    });

    it('sync every key column, which Electric names rows by', async () => {
      for (const { table, columns } of Object.values(shapes)) {
        const key = await sql`SELECT a.attname FROM pg_index i
          JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
          WHERE i.indrelid=${table}::regclass AND i.indisprimary`;
        expect(columns).toEqual(expect.arrayContaining(key.map(({ attname }) => attname)));
      }
    });

    it('take nothing from the request but where to resume', async () => {
      const asked = electric();
      const hostile = new URLSearchParams({
        offset: '0_0',
        handle: 'other-handle',
        cursor: '1',
        live: 'true',
        table: 'session',
        columns: 'token',
        where: 'true',
        'params[1]': bob.id,
        params: JSON.stringify([bob.id]),
        subset__where: 'true',
        subset__params: '{}',
        replica: 'full',
        secret: 'guess',
        source_id: 'other',
        database_id: 'other',
      });
      const response = await request(`shapes/categories?${hostile}`, {
        as: ada,
        headers: { Cookie: bob.cookie, 'X-User-Id': bob.id },
      });
      expect(response.status).toBe(200);
      expect(asked).toHaveLength(1);
      expect(Object.fromEntries(asked[0]!.searchParams)).toEqual({
        offset: '0_0',
        handle: 'other-handle',
        cursor: '1',
        live: 'true',
        table: 'categories',
        columns: shapes.categories!.columns.join(','),
        where: shapes.categories!.where,
        'params[1]': ada.id,
        secret: 'electric-secret',
      });
    });

    it('are kept by no cache and pass on what the client needs', async () => {
      electric('[{"value":1}]');
      const response = await request('shapes/homes?offset=-1', { as: ada });
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(response.headers.get('vary')).toContain('authorization');
      expect(response.headers.get('electric-handle')).toBe('handle');
      expect(response.headers.get('content-encoding')).toBeNull();
      expect(await response.text()).toBe('[{"value":1}]');
    });

    it('reach Electric only for a session on this protocol, and for a shape there is', async () => {
      const asked = electric();
      const path = 'shapes/categories?offset=-1';
      expect((await request(path)).status).toBe(401);
      expect((await request(path, { headers: { Authorization: 'Bearer ' } })).status).toBe(401);
      const outdated = { [API_PROTOCOL_HEADER]: '2' };
      expect((await request(path, { as: ada, headers: outdated })).status).toBe(426);
      const none = [
        'user',
        'session',
        'home_members',
        'completionTombstones',
        'push_subscriptions',
        '__proto__',
        '',
      ];
      for (const name of [...none, 'completion_tombstones', 'constructor']) {
        expect((await request(`shapes/${name}?offset=-1`, { as: ada })).status, name).toBe(404);
      }
      for (const method of ['POST', 'PUT', 'DELETE']) {
        expect((await request(path, { as: ada, method })).status).toBe(404);
      }
      expect(asked).toHaveLength(0);
    });
  });
});
