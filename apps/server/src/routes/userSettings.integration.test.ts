import { API_PROTOCOL_HEADER } from '@bounce/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  expectTxid,
  startTestServer,
  type TestAccount,
  type TestServer,
  testPostgres,
} from '../testing/server';

// Run inside the worktree stack. Each suite migrates and drops its own empty database.
describe.skipIf(!testPostgres)('user settings against Postgres', { timeout: 30_000 }, () => {
  let server: TestServer;
  let sql: TestServer['sql'];
  let ada: TestAccount;
  let bob: TestAccount;

  const save = (as: TestAccount, body: unknown, headers?: Record<string, string>) =>
    server.request('user-settings', { method: 'PATCH', body, as, headers });
  const row = async (as: TestAccount) =>
    (await sql`SELECT *, xmin::text FROM user_settings WHERE user_id=${as.id}`)[0];
  const shape = () => server.shapes.userSettings!;
  /** What the shape gives a user, as Electric would select it. */
  const synced = (as: TestAccount | string) =>
    sql.unsafe(
      `SELECT ${shape().columns.join(', ')} FROM ${shape().table} WHERE ${shape().where}`,
      [typeof as === 'string' ? as : as.id],
    );

  beforeAll(async () => {
    server = await startTestServer('user_settings');
    sql = server.sql;
    ada = await server.account('UTC');
    bob = await server.account('UTC');
  }, 60_000);
  afterAll(async () => server?.stop());

  it('makes the row on the first write, with the defaults for the rest', async () => {
    expect(await row(ada)).toBeUndefined();
    const txid = await expectTxid(save(ada, { showHomeFreshness: false }));
    const stored = await row(ada);
    expect(stored).toMatchObject({
      user_id: ada.id,
      show_home_freshness: false,
      sound: true,
      snooze_minutes: 30,
      reminder_times: null,
    });
    expect(String(txid)).toBe(stored!.xmin);
  });

  it('lets the last write win per field', async () => {
    const times = { morning: '07:00', afternoon: '12:30', evening: '20:00' };
    await expectTxid(save(ada, { sound: false }));
    await expectTxid(save(ada, { snoozeMinutes: 60, reminderTimes: times }));
    await expectTxid(save(ada, { showHomeFreshness: true }));
    expect(await row(ada)).toMatchObject({
      show_home_freshness: true,
      sound: false,
      snooze_minutes: 60,
      reminder_times: times,
    });
    await expectTxid(save(ada, { reminderTimes: null }));
    expect(await row(ada)).toMatchObject({
      sound: false,
      snooze_minutes: 60,
      reminder_times: null,
    });
  });

  it('takes a write sent again, and touches the row so it streams', async () => {
    const before = await row(ada);
    const changes = { sound: false };
    const first = await expectTxid(save(ada, changes));
    const again = await expectTxid(save(ada, changes));
    expect(first).not.toBeNull();
    expect(again).not.toBe(first);
    const after = await row(ada);
    expect(after).toMatchObject({ sound: false, snooze_minutes: before!.snooze_minutes });
    const time = (value: unknown) => new Date(String(value)).getTime();
    expect(time(after!.updated_at)).toBeGreaterThan(time(before!.updated_at));
    expect(after!.created_at).toEqual(before!.created_at);
    expect(String(again)).toBe(after!.xmin);
  });

  it('writes only the user’s own row, whatever the request says', async () => {
    await expectTxid(save(bob, { snoozeMinutes: 15 }));
    const adas = await row(ada);
    const claims: Record<string, string>[] = [{ 'X-User-Id': ada.id }, { Cookie: ada.cookie }];
    for (const headers of claims) {
      await expectTxid(save(bob, { sound: true }, headers));
    }
    expect(
      (
        await server.request(`user-settings?userId=${ada.id}`, {
          method: 'PATCH',
          body: { snoozeMinutes: 60 },
          as: bob,
        })
      ).status,
    ).toBe(200);
    expect(await row(ada)).toEqual(adas);
    expect(await row(bob)).toMatchObject({ sound: true, snooze_minutes: 60 });
  });

  it('refuses what is not a setting, and anyone without a session or the protocol', async () => {
    const before = await sql`SELECT *, xmin::text FROM user_settings ORDER BY user_id`;
    for (const body of [
      {},
      { snoozeMinutes: 45 },
      { userId: bob.id },
      { sound: false, userId: bob.id },
      { theme: 'dark' },
      { reminderTimes: { morning: '25:00', afternoon: '13:00', evening: '18:00' } },
    ]) {
      expect((await save(ada, body)).status, JSON.stringify(body)).toBe(400);
    }
    expect(
      (await server.request('user-settings', { method: 'PATCH', body: { sound: true } })).status,
    ).toBe(401);
    const bearer = { Authorization: 'Bearer nothing' };
    expect(
      (
        await server.request('user-settings', {
          method: 'PATCH',
          body: { sound: true },
          headers: bearer,
        })
      ).status,
    ).toBe(401);
    expect((await save(ada, { sound: true }, { [API_PROTOCOL_HEADER]: '2' })).status).toBe(426);
    for (const method of ['GET', 'POST', 'PUT', 'DELETE']) {
      expect((await server.request('user-settings', { method, as: ada })).status, method).toBe(404);
    }
    expect(await sql`SELECT *, xmin::text FROM user_settings ORDER BY user_id`).toEqual(before);
  });

  it('syncs each user only their own row', async () => {
    for (const as of [ada, bob]) {
      const read = await synced(as);
      expect(read).toHaveLength(1);
      expect(read[0]).toMatchObject({ user_id: as.id });
      // Nothing of the row is kept from a device.
      expect(Object.keys(read[0]!).sort()).toEqual([...shape().columns].sort());
    }
    expect(await synced('nobody')).toHaveLength(0);
    // Not even by sharing a home with the user.
    await sql`INSERT INTO home_members (home_id, user_id) VALUES (${ada.homeId}, ${bob.id})`;
    try {
      expect((await synced(bob)).map(({ user_id }) => user_id)).toEqual([bob.id]);
    } finally {
      await sql`DELETE FROM home_members WHERE home_id=${ada.homeId} AND user_id=${bob.id}`;
    }
  });

  it('goes with its user, and only theirs', async () => {
    const leaving = await server.account('UTC');
    await expectTxid(save(leaving, { sound: false }));
    expect(await row(leaving)).toBeDefined();
    await sql`DELETE FROM "user" WHERE id=${leaving.id}`;
    expect(await row(leaving)).toBeUndefined();
    expect(await row(ada)).toBeDefined();
    expect(await row(bob)).toBeDefined();
  });
});
