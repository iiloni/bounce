import { createDecipheriv, createECDH, hkdfSync, randomBytes } from 'node:crypto';
import { pushKeySchema, pushMessageSchema, testPushResponseSchema } from '@bounce/shared';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  startTestServer,
  type TestAccount,
  type TestServer,
  testPostgres,
} from '../testing/server';

/** A browser's side of a subscription: the keys it gives out, and the one that reads pushes. */
function browser(
  endpoint = `https://fcm.googleapis.com/fcm/send/${randomBytes(8).toString('hex')}`,
) {
  const receiver = createECDH('prime256v1');
  receiver.generateKeys();
  const auth = randomBytes(16);
  return {
    endpoint,
    keys: {
      p256dh: receiver.getPublicKey().toString('base64url'),
      auth: auth.toString('base64url'),
    },
    /** Reads a push as this browser would (RFC 8291). */
    read(body: Buffer) {
      const salt = body.subarray(0, 16);
      const length = body.readUInt8(20);
      const sender = body.subarray(21, 21 + length);
      const sealed = body.subarray(21 + length);
      const hkdf = (hkdfSalt: Buffer, key: Buffer, info: string | Buffer, size: number) =>
        Buffer.from(hkdfSync('sha256', key, hkdfSalt, info, size));
      const material = hkdf(
        auth,
        receiver.computeSecret(sender),
        Buffer.concat([Buffer.from('WebPush: info\0'), receiver.getPublicKey(), sender]),
        32,
      );
      const decipher = createDecipheriv(
        'aes-128-gcm',
        hkdf(salt, material, 'Content-Encoding: aes128gcm\0', 16),
        hkdf(salt, material, 'Content-Encoding: nonce\0', 12),
      );
      decipher.setAuthTag(sealed.subarray(-16));
      const plain = Buffer.concat([decipher.update(sealed.subarray(0, -16)), decipher.final()]);
      return pushMessageSchema.parse(JSON.parse(plain.subarray(0, -1).toString()));
    },
  };
}
type Browser = ReturnType<typeof browser>;

// Run inside the worktree stack. Each suite migrates and drops its own empty database.
describe.skipIf(!testPostgres)('push subscriptions against Postgres', { timeout: 30_000 }, () => {
  let server: TestServer;
  let sql: TestServer['sql'];
  let ada: TestAccount;
  let bob: TestAccount;

  const subscribe = (as: TestAccount, { endpoint, keys }: Browser) =>
    server.request('push/subscriptions', { body: { endpoint, keys }, as });
  const unsubscribe = (as: TestAccount, endpoint: string) =>
    server.request('push/subscriptions', { method: 'DELETE', body: { endpoint }, as });
  const sendTest = async (as: TestAccount, endpoint: string) => {
    const response = await server.request('push/test', { body: { endpoint }, as });
    expect(response.status, await response.clone().text()).toBe(200);
    return testPushResponseSchema.parse(await response.json()).sent;
  };
  const endpoints = async (as: TestAccount) =>
    (
      await sql`SELECT endpoint FROM push_subscriptions WHERE user_id=${as.id} ORDER BY endpoint`
    ).map((row) => row.endpoint as string);
  /** Push services that take every message, or answer with `status`. */
  function pushServices(status = 201) {
    const fetch = vi.fn(
      async (_url: string, _init: RequestInit) =>
        new Response(status === 201 ? null : 'no', { status }),
    );
    vi.stubGlobal('fetch', fetch);
    return fetch;
  }

  beforeAll(async () => {
    server = await startTestServer('push');
    sql = server.sql;
    ada = await server.account('UTC');
    bob = await server.account('UTC');
  }, 60_000);
  afterEach(() => vi.unstubAllGlobals());
  afterAll(async () => server?.stop());

  it('answers only a signed-in user', async () => {
    const one = browser();
    for (const [path, method, body] of [
      ['push/key', 'GET', undefined],
      ['push/subscriptions', 'POST', { endpoint: one.endpoint, keys: one.keys }],
      ['push/subscriptions', 'DELETE', { endpoint: one.endpoint }],
      ['push/test', 'POST', { endpoint: one.endpoint }],
    ] as const) {
      expect((await server.request(path, { method, body })).status, path).toBe(401);
    }
  });

  it('makes one key pair and keeps it in the database', async () => {
    const first = await server.request('push/key', { as: ada });
    expect(first.headers.get('cache-control')).toBe('no-store');
    const { publicKey } = pushKeySchema.parse(await first.json());
    expect(Buffer.from(publicKey, 'base64url')).toHaveLength(65);
    const second = pushKeySchema.parse(
      await (await server.request('push/key', { as: bob })).json(),
    );
    expect(second.publicKey).toBe(publicKey);
    const rows = await sql`SELECT public_key FROM push_keys`;
    expect(rows.map((row) => row.public_key)).toEqual([publicKey]);
  });

  it('refuses endpoints off the allowlisted push hosts and keys it cannot encrypt to', async () => {
    const fetch = pushServices();
    for (const endpoint of [
      'https://169.254.169.254/latest/meta-data',
      'https://localhost/push',
      'http://fcm.googleapis.com/fcm/send/abc',
      'https://push.apple.com.evil.example/abc',
    ]) {
      const response = await subscribe(ada, browser(endpoint));
      expect(response.status, endpoint).toBe(400);
    }
    const bad = browser();
    for (const keys of [
      { ...bad.keys, p256dh: 'not-a-key' },
      { ...bad.keys, auth: 'short' },
    ]) {
      const response = await server.request('push/subscriptions', {
        body: { endpoint: bad.endpoint, keys },
        as: ada,
      });
      expect(response.status).toBe(400);
    }
    expect(await endpoints(ada)).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('sends a test notification its browser can read, saying whose it is', async () => {
    const fetch = pushServices();
    const phone = browser();
    expect((await subscribe(ada, phone)).status).toBe(200);
    // Saving the same browser again replaces its keys rather than adding a row.
    expect((await subscribe(ada, phone)).status).toBe(200);
    expect(await endpoints(ada)).toEqual([phone.endpoint]);

    expect(await sendTest(ada, phone.endpoint)).toBe(1);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe(phone.endpoint);
    expect(init.headers).toMatchObject({ 'Content-Encoding': 'aes128gcm' });
    const message = phone.read(Buffer.from(init.body as Uint8Array));
    expect(message).toEqual({
      type: 'test',
      trackerId: null,
      title: 'Bounce notifications are on',
      body: 'Reminders will show up here.',
      userId: ada.id,
    });
    await unsubscribe(ada, phone.endpoint);
  });

  it('keeps each account to its own subscriptions on a shared browser', async () => {
    const fetch = pushServices();
    const shared = browser();
    expect((await subscribe(ada, shared)).status).toBe(200);
    expect((await subscribe(bob, shared)).status).toBe(200);

    // Bob's test reaches Bob's row only, and says it is Bob's.
    expect(await sendTest(bob, shared.endpoint)).toBe(1);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(shared.read(Buffer.from(fetch.mock.calls[0]![1].body as Uint8Array)).userId).toBe(
      bob.id,
    );
    // An endpoint Bob never subscribed is sent nothing on his say.
    const adaOnly = browser();
    expect((await subscribe(ada, adaOnly)).status).toBe(200);
    expect(await sendTest(bob, adaOnly.endpoint)).toBe(0);
    expect(fetch).toHaveBeenCalledTimes(1);

    // Bob leaving takes only his row; Ada's on the same browser stays.
    expect((await unsubscribe(bob, shared.endpoint)).status).toBe(200);
    expect((await unsubscribe(bob, adaOnly.endpoint)).status).toBe(200);
    expect(await endpoints(bob)).toEqual([]);
    expect(await endpoints(ada)).toEqual([shared.endpoint, adaOnly.endpoint].sort());

    await unsubscribe(ada, shared.endpoint);
    await unsubscribe(ada, adaOnly.endpoint);
  });

  it('drops a subscription its push service no longer knows, for that account only', async () => {
    const dropped = browser();
    expect((await subscribe(ada, dropped)).status).toBe(200);
    expect((await subscribe(bob, dropped)).status).toBe(200);
    for (const status of [404, 410]) {
      pushServices(status);
      expect(await sendTest(ada, dropped.endpoint)).toBe(0);
      expect(await endpoints(ada)).toEqual([]);
      expect((await subscribe(ada, dropped)).status).toBe(200);
    }
    // Bob learns of it when Bob is next sent something.
    expect(await endpoints(bob)).toEqual([dropped.endpoint]);

    // A push service that fails for now keeps the subscription.
    pushServices(503);
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await sendTest(ada, dropped.endpoint)).toBe(0);
    expect(logged).toHaveBeenCalledWith(
      'Could not send a notification through fcm.googleapis.com',
      expect.objectContaining({ message: 'Push service answered 503' }),
    );
    logged.mockRestore();
    expect(await endpoints(ada)).toEqual([dropped.endpoint]);

    await unsubscribe(ada, dropped.endpoint);
    await unsubscribe(bob, dropped.endpoint);
  });

  it('keeps a subscription its browser saved again while a send was refused', async () => {
    const renewed = browser();
    expect((await subscribe(ada, renewed)).status).toBe(200);
    const again = browser(renewed.endpoint);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        // The browser saves new keys for the endpoint while the push service answers.
        expect((await subscribe(ada, again)).status).toBe(200);
        return new Response('gone', { status: 410 });
      }),
    );
    expect(await sendTest(ada, renewed.endpoint)).toBe(0);
    const [row] = await sql`SELECT p256dh FROM push_subscriptions WHERE user_id=${ada.id}`;
    expect(row?.p256dh).toBe(again.keys.p256dh);
    await unsubscribe(ada, renewed.endpoint);
  });

  it('keeps a user to their newest browsers', async () => {
    const carol = await server.account('UTC');
    const browsers = Array.from({ length: 22 }, () => browser());
    for (const [index, each] of browsers.entries()) {
      expect((await subscribe(carol, each)).status).toBe(200);
      // Saved in order, a millisecond apart at least.
      await sql`UPDATE push_subscriptions SET created_at = now() - make_interval(secs => ${100 - index})
        WHERE user_id=${carol.id} AND endpoint=${each.endpoint}`;
    }
    const kept = await endpoints(carol);
    expect(kept).toHaveLength(20);
    expect(kept).toEqual(
      browsers
        .slice(2)
        .map(({ endpoint }) => endpoint)
        .sort(),
    );
    // Saving an old browser again makes it the newest.
    expect((await subscribe(carol, browsers[0]!)).status).toBe(200);
    expect(await endpoints(carol)).toContain(browsers[0]!.endpoint);
    expect(await endpoints(carol)).not.toContain(browsers[2]!.endpoint);
    // Nobody else's are touched.
    const bobs = browser();
    expect((await subscribe(bob, bobs)).status).toBe(200);
    expect(await endpoints(bob)).toEqual([bobs.endpoint]);
    await unsubscribe(bob, bobs.endpoint);
  });

  it('forgets a deleted account’s subscriptions', async () => {
    const dave = await server.account('UTC');
    expect((await subscribe(dave, browser())).status).toBe(200);
    await sql`DELETE FROM "user" WHERE id=${dave.id}`;
    expect(await endpoints(dave)).toEqual([]);
  });
});
