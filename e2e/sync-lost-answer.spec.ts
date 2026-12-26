import { type BrowserContext, expect, type Page, test } from './fixtures';
import {
  APP_LOAD_TIMEOUT,
  addTag,
  addTracker,
  bounceTracker,
  type Collection,
  disconnect,
  expectAgreement,
  expectStored,
  pulseSection,
  SYNC_TIMEOUT,
  serverRows,
  shownRows,
  signUp,
  type TestAccount,
  tracker,
} from './helpers';

// Changes that reached the server while its answer was lost. The app sends them again, and the
// server says that it has them already (`docs/sync.md`, "Taken").

const NOT_LAYOUT = 'What the device keeps does not depend on the layout; the Bounce runs on both.';

test.beforeEach(() => test.slow());

type Answer = { txid: number | null; appliedTxid?: number };

/** The server gets the first such request, and its answer is lost. Lists what it answers to all. */
async function loseAnswer(context: BrowserContext, method: string, path: RegExp) {
  const answers: Answer[] = [];
  await context.route(path, async (route) => {
    if (route.request().method() !== method) return route.fallback();
    const response = await route.fetch();
    answers.push(await response.json());
    if (answers.length > 1) return route.fulfill({ response });
    await route.abort('connectionreset');
  });
  return answers;
}

/** What the device keeps of changes: `tx:` for those to send, `taken:` for those the server has. */
const kept = (page: Page, account: TestAccount, prefix: 'tx:' | 'taken:') =>
  page.evaluate(
    ([name, prefix]) =>
      new Promise<number>((resolve, reject) => {
        const request = indexedDB.open(name);
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const database = request.result;
          const keys = database
            .transaction('transactions')
            .objectStore('transactions')
            .getAllKeys();
          keys.onerror = () => reject(keys.error);
          keys.onsuccess = () => {
            database.close();
            resolve(keys.result.filter((key) => String(key).startsWith(prefix)).length);
          };
        };
      }),
    [`bounce-outbox-${account.user.id}`, prefix] as const,
  );

const blockShapes = (context: BrowserContext) =>
  context.route('**/api/shapes/**', (route) => route.abort('connectionrefused'));

/** Closes the app and opens it again without a connection. */
async function reopenOffline(page: Page) {
  const context = page.context();
  const reconnect = await disconnect(context);
  const reopened = await context.newPage();
  await page.close();
  await reopened.goto('/');
  return { page: reopened, reconnect };
}

/** A tracker never done, one done twice that has a reminder, and a tag, all stored. */
async function start(page: Page) {
  const account = await signUp(page);
  await addTracker(page, 'Bed sheets', 14);
  await addTracker(page, 'Filter', 30);
  await page.evaluate(async () => {
    const { trackersCollection } = await import(/* @vite-ignore */ '/src/lib/collections.ts');
    const { complete } = await import(/* @vite-ignore */ '/src/lib/completions.ts');
    const { addDueReminder } = await import(/* @vite-ignore */ '/src/lib/reminders.ts');
    const filter = [...trackersCollection.values()].find(({ name }) => name === 'Filter');
    complete(filter.id, undefined, 'First');
    complete(filter.id, undefined, 'Second');
    addDueReminder(filter.id, { daysBefore: 1, time: '09:00', repeatDaily: false });
  });
  await addTag(page, 'Kitchen');
  await expectAgreement(page, account, ['tags', 'trackers', 'completions', 'reminders']);
  for (const collection of ['trackers', 'completions'] as const)
    await expectStored(page, collection, 2);
  for (const collection of ['tags', 'reminders'] as const) await expectStored(page, collection, 1);
  await expect.poll(() => kept(page, account, 'taken:')).toBe(0);
  return account;
}

/** Waits until the server has said that it has the change, and nothing is left to send. */
async function resent(page: Page, account: TestAccount, answers: Answer[]) {
  await expect.poll(() => answers.length, { timeout: SYNC_TIMEOUT }).toBe(2);
  await expect.poll(() => kept(page, account, 'tx:')).toBe(0);
}

test('a Bounce whose answer was lost is there after a restart offline', async ({
  page,
  context,
}) => {
  const account = await start(page);
  await page.goto('/');
  await expect(tracker(page, 'Bed sheets')).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
  await blockShapes(context);
  const answers = await loseAnswer(context, 'POST', /\/completions$/);
  await bounceTracker(page, 'Bed sheets');
  await resent(page, account, answers);
  // The server did not make it twice.
  expect(answers[0]?.txid).toEqual(expect.any(Number));
  expect(answers[1]?.txid).toBeNull();

  const reopened = await reopenOffline(page);
  await expect
    .poll(async () => (await shownRows(reopened.page, 'completions')).length, {
      timeout: APP_LOAD_TIMEOUT,
    })
    .toBe(3);
  // It does not ask to be bounced a second time.
  await expect(reopened.page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(
    pulseSection(reopened.page, 'Needs Bounce').getByRole('article', { name: 'Bed sheets' }),
  ).toHaveCount(0);

  await context.unroute('**/api/shapes/**');
  await reopened.reconnect();
  await expect
    .poll(() => kept(reopened.page, account, 'taken:'), { timeout: SYNC_TIMEOUT })
    .toBe(0);
  await expectAgreement(reopened.page, account, ['completions']);
  expect(await shownRows(reopened.page, 'completions')).toHaveLength(3);
});

/** Each changes something through the app's own operations, and says what is then shown of it. */
const CHANGES: {
  what: string;
  method: string;
  path: RegExp;
  collection: Collection;
  act: () => Promise<void>;
  shown: (rows: Record<string, unknown>[]) => unknown;
  expected: unknown;
}[] = [
  {
    what: 'a new tracker',
    method: 'POST',
    path: /\/api\/trackers$/,
    collection: 'trackers',
    act: async () => {
      const { createTracker } = await import(/* @vite-ignore */ '/src/lib/trackers.ts');
      createTracker(
        { name: 'Gutters', scheduleType: 'relative', schedule: { every: 9, unit: 'day' } },
        null,
      );
    },
    shown: (rows) => rows.map(({ name }) => name).sort(),
    expected: ['Bed sheets', 'Filter', 'Gutters'],
  },
  {
    what: 'a new tag',
    method: 'POST',
    path: /\/api\/tags$/,
    collection: 'tags',
    act: async () => {
      const { createTag } = await import(/* @vite-ignore */ '/src/lib/tags.ts');
      createTag('Garden');
    },
    shown: (rows) => rows.map(({ name }) => name).sort(),
    expected: ['Garden', 'Kitchen'],
  },
  {
    what: 'a tag put on a tracker',
    method: 'POST',
    path: /\/api\/trackers\/[^/]+\/tags$/,
    collection: 'trackerTags',
    act: async () => {
      const lib = await import(/* @vite-ignore */ '/src/lib/collections.ts');
      const { editTracker } = await import(/* @vite-ignore */ '/src/lib/trackers.ts');
      const [tracker] = lib.trackersCollection.values();
      const [tag] = lib.tagsCollection.values();
      editTracker(tracker.id, { tags: { added: [tag.id], removed: [] } });
    },
    shown: (rows) => rows.length,
    expected: 1,
  },
  {
    what: 'a new reminder',
    method: 'POST',
    path: /\/api\/reminders$/,
    collection: 'reminders',
    act: async () => {
      const { trackersCollection } = await import(/* @vite-ignore */ '/src/lib/collections.ts');
      const { addDueReminder } = await import(/* @vite-ignore */ '/src/lib/reminders.ts');
      const [tracker] = trackersCollection.values();
      addDueReminder(tracker.id, { daysBefore: 2, time: '07:30', repeatDaily: true });
    },
    shown: (rows) => rows.map(({ time }) => time).sort(),
    expected: ['07:30', '09:00'],
  },
  {
    what: 'an undone Bounce',
    method: 'DELETE',
    path: /\/completions\/[^/]+$/,
    collection: 'completions',
    act: async () => {
      const { completionsCollection } = await import(/* @vite-ignore */ '/src/lib/collections.ts');
      const { removeCompletion } = await import(/* @vite-ignore */ '/src/lib/completions.ts');
      const second = [...completionsCollection.values()].find(({ note }) => note === 'Second');
      removeCompletion(second.id);
    },
    shown: (rows) => rows.map(({ note }) => note),
    expected: ['First'],
  },
  // The server writes a repeated edit again, so these name a transaction of their own.
  {
    what: 'a tracker’s edit',
    method: 'PATCH',
    path: /\/api\/trackers\/[^/]+$/,
    collection: 'trackers',
    act: async () => {
      const { trackersCollection } = await import(/* @vite-ignore */ '/src/lib/collections.ts');
      const { updateTracker } = await import(/* @vite-ignore */ '/src/lib/trackers.ts');
      const filter = [...trackersCollection.values()].find(({ name }) => name === 'Filter');
      updateTracker(filter.id, { name: 'Water filter' });
    },
    shown: (rows) => rows.map(({ name }) => name).sort(),
    expected: ['Bed sheets', 'Water filter'],
  },
  {
    what: 'a reminder’s edit',
    method: 'PATCH',
    path: /\/api\/reminders\/[^/]+$/,
    collection: 'reminders',
    act: async () => {
      const { remindersCollection } = await import(/* @vite-ignore */ '/src/lib/collections.ts');
      const { editDueReminder } = await import(/* @vite-ignore */ '/src/lib/reminders.ts');
      const [reminder] = remindersCollection.values();
      editDueReminder(reminder.id, { time: '18:00' });
    },
    shown: (rows) => rows.map(({ time }) => time),
    expected: ['18:00'],
  },
  {
    what: 'a changed setting',
    method: 'PATCH',
    path: /\/api\/user-settings$/,
    collection: 'userSettings',
    act: async () => {
      const { updateUserSettings } = await import(/* @vite-ignore */ '/src/lib/userSettings.ts');
      updateUserSettings({ sound: false });
    },
    shown: (rows) => rows.map(({ sound }) => sound),
    expected: [false],
  },
];

for (const { what, method, path, collection, act, shown, expected } of CHANGES)
  test(`${what} whose answer was lost is there after a restart offline`, async ({
    page,
    context,
    isMobile,
  }) => {
    test.skip(isMobile, NOT_LAYOUT);
    const account = await start(page);
    await blockShapes(context);
    const answers = await loseAnswer(context, method, path);
    await page.evaluate(act);
    await resent(page, account, answers);
    const reopened = await reopenOffline(page);
    const now = async (page: Page) => shown(await shownRows(page, collection));
    await expect.poll(() => now(reopened.page), { timeout: APP_LOAD_TIMEOUT }).toEqual(expected);

    await context.unroute('**/api/shapes/**');
    await reopened.reconnect();
    await expect
      .poll(() => kept(reopened.page, account, 'taken:'), { timeout: SYNC_TIMEOUT })
      .toBe(0);
    await expectAgreement(reopened.page, account, [collection]);
    expect(await now(reopened.page)).toEqual(expected);
  });

test('a Bounce whose answer was lost does not come back once another device undid it', async ({
  page,
  context,
  isMobile,
}) => {
  test.skip(isMobile, NOT_LAYOUT);
  const account = await start(page);
  await blockShapes(context);
  const answers = await loseAnswer(context, 'POST', /\/completions$/);
  const { id, trackerId } = await page.evaluate(async () => {
    const lib = await import(/* @vite-ignore */ '/src/lib/collections.ts');
    const { complete } = await import(/* @vite-ignore */ '/src/lib/completions.ts');
    const sheets = [...lib.trackersCollection.values()].find(({ name }) => name === 'Bed sheets');
    return { id: String(complete(sheets.id)), trackerId: String(sheets.id) };
  });
  await resent(page, account, answers);
  await expect.poll(() => kept(page, account, 'taken:')).toBe(1);
  const undone = await page.request.delete(`/api/trackers/${trackerId}/completions/${id}`, {
    headers: account.headers,
  });
  expect(undone.ok()).toBe(true);

  await context.unroute('**/api/shapes/**');
  const reopened = await context.newPage();
  await page.close();
  await reopened.goto('/');
  await expectAgreement(reopened, account, ['completions']);
  await expect.poll(() => kept(reopened, account, 'taken:'), { timeout: SYNC_TIMEOUT }).toBe(0);
  expect((await shownRows(reopened, 'completions')).map((row) => row.id)).not.toContain(id);
  const offline = await reopenOffline(reopened);
  await expect
    .poll(async () => (await shownRows(offline.page, 'completions')).length, {
      timeout: APP_LOAD_TIMEOUT,
    })
    .toBe(2);
});

test('what the server names for a change it has already always streams', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'What Electric streams does not depend on the layout.');
  // A device shows such a change until then, over what others do.
  const account = await start(page);
  const { headers } = account;
  const [completion] = await serverRows(page.request, account, 'completions');
  const [reminder] = await serverRows(page.request, account, 'reminders');
  const [tag] = await serverRows(page.request, account, 'tags');
  const tracker = `/api/trackers/${completion?.trackerId}`;
  const ok = async (method: 'post' | 'patch' | 'delete', url: string, data?: object) => {
    const answer = await page.request[method](url, { headers, ...(data ? { data } : {}) });
    expect(answer.ok(), `${method} ${url}`).toBe(true);
    return (await answer.json()) as Answer;
  };
  await ok('post', `${tracker}/tags`, { tagId: tag?.id });
  // This writes the reminder too, but only when it rings, which no device syncs.
  const moved = await ok('patch', tracker, {
    scheduleType: 'relative',
    schedule: { every: 90, unit: 'day' },
  });
  const undone = `${tracker}/completions/${completion?.id}`;
  const reschedules = await ok('post', '/api/reminders', reminder);
  expect(reschedules).toEqual({ txid: null, appliedTxid: moved.txid });
  const answers: [Collection, Answer][] = [
    ['reminders', reschedules],
    ['trackerTags', await ok('post', `${tracker}/tags`, { tagId: tag?.id })],
    ['tags', await ok('post', '/api/tags', tag)],
    ['completions', await ok('post', `${tracker}/completions`, completion)],
    [
      'trackers',
      await ok('post', '/api/trackers', (await serverRows(page.request, account, 'trackers'))[0]),
    ],
  ];
  await ok('delete', undone);
  answers.push(['completions', await ok('delete', undone)]);
  const named: [Collection, unknown][] = answers.map(([collection, { txid, appliedTxid }]) => {
    expect(txid, collection).toBeNull();
    return [collection, appliedTxid];
  });
  // An edit that is sent again is written again. `sync-taken.spec.ts` has the other collections.
  for (const [collection, url, data] of [
    ['reminders', `/api/reminders/${reminder?.id}`, { time: reminder?.time }],
    ['homes', '/api/home', { timeZone: account.timeZone }],
  ] as const)
    named.push([collection, (await ok('patch', url, data)).txid]);
  for (const [collection, transaction] of named) {
    expect(transaction, collection).toEqual(expect.any(Number));
    const streamed = page.evaluate(
      async ([collection, txid, ms]) => {
        const collections = await import(/* @vite-ignore */ '/src/lib/collections.ts');
        return collections[`${collection}Collection`].utils.awaitTxId(txid, ms).catch(String);
      },
      [collection, Number(transaction), SYNC_TIMEOUT] as const,
    );
    expect(await streamed, collection).toBe(true);
  }
});

test('a new tag from before the first sync whose answer was lost is there after a restart offline', async ({
  page,
  context,
  isMobile,
}) => {
  test.skip(isMobile, NOT_LAYOUT);
  const tags = '**/api/shapes/tags**';
  await context.route(tags, (route) => route.abort('connectionrefused'));
  const account = await signUp(page);
  // Then nothing streams. If another table did, the page would think it is online and go on waiting
  // for the tags, with New tag disabled.
  const shapes = '**/api/shapes/**';
  await context.route(shapes, (route) => route.abort('connectionrefused'));
  const answers = await loseAnswer(context, 'POST', /\/api\/tags$/);
  await addTag(page, 'Kitchen');
  await expect.poll(() => answers.length, { timeout: SYNC_TIMEOUT }).toBe(2);
  expect(answers[1]).toEqual({ txid: null, appliedTxid: answers[0]?.txid });
  await expect.poll(() => kept(page, account, 'tx:')).toBe(0);
  expect(await kept(page, account, 'taken:')).toBe(1);

  const reopened = await reopenOffline(page);
  const shown = async () => (await shownRows(reopened.page, 'tags')).map(({ name }) => name);
  await expect.poll(shown, { timeout: APP_LOAD_TIMEOUT }).toEqual(['Kitchen']);
  await context.unroute(tags);
  await context.unroute(shapes);
  await reopened.reconnect();
  await expect
    .poll(() => kept(reopened.page, account, 'taken:'), { timeout: SYNC_TIMEOUT })
    .toBe(0);
  await expectAgreement(reopened.page, account, ['tags']);
});
