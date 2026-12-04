import { expect, type Page, test } from '@playwright/test';
import { addDays, dateInZone } from '../packages/shared/src/engine/dates.ts';
import {
  APP_LOAD_TIMEOUT,
  addTag,
  addTracker,
  completeTracker,
  deleteTag,
  disconnect,
  expectAgreement,
  expectStored,
  expectTags,
  openTrackers,
  SYNC_TIMEOUT,
  serverRows,
  shownRows,
  signUp,
  syncStatus,
  type TestAccount,
  tracker,
  trackerHistory,
} from './helpers';

/** The zone of the tests' homes, where midnight is hours away. */
const ZONE = new Date().getUTCHours() < 18 ? 'UTC' : 'Pacific/Fiji';

/** The date there some days before today. */
const daysAgo = (days: number) => addDays(dateInZone(new Date(), ZONE), -days);

const completions = async (page: Page, account: TestAccount) =>
  (await serverRows(page.request, account, 'completions'))
    .map(({ completedOn, dueOn }) => `${completedOn} for ${dueOn}`)
    .sort();

const undo = (page: Page, name: string, label: string) =>
  tracker(page, name).getByRole('button', { name: label, exact: true }).click();

async function removeFirst(page: Page, name: string) {
  const row = tracker(page, name);
  await row.locator('details').evaluate((details: HTMLDetailsElement) => {
    details.open = true;
  });
  await row
    .getByRole('button', { name: /^Remove the completion of/ })
    .first()
    .click();
}

/** Waits until everything a page did has reached the server and come back. */
async function expectSynced(page: Page, account: TestAccount) {
  await expect(syncStatus(page)).toHaveCount(0, { timeout: SYNC_TIMEOUT });
  await expectAgreement(page, account);
}

test('a tracker’s life offline is kept over a reload, and arrives as it was shown', async ({
  page,
  context,
}) => {
  const account = await signUp(page, ZONE);
  await openTrackers(page);
  await expectStored(page, 'homes', 1);
  const reconnect = await disconnect(context);

  await addTracker(page, 'Bed sheets', 14, daysAgo(20));
  await expect(tracker(page, 'Bed sheets')).toContainText(`overdue · due ${daysAgo(6)}`);
  await expect(trackerHistory(page, 'Bed sheets')).toHaveText([`${daysAgo(20)}, Last Done`]);

  await completeTracker(page, 'Bed sheets');
  await expect(tracker(page, 'Bed sheets')).toContainText('fresh');
  await undo(page, 'Bed sheets', 'Undo');
  await expect(tracker(page, 'Bed sheets')).toContainText('overdue');
  await expect(trackerHistory(page, 'Bed sheets')).toHaveCount(1);

  await completeTracker(page, 'Bed sheets');
  const listed = [`${daysAgo(0)}, for ${daysAgo(6)}`, `${daysAgo(20)}, Last Done`];
  await expect(trackerHistory(page, 'Bed sheets')).toHaveText(listed);
  await removeFirst(page, 'Bed sheets');
  await expect(trackerHistory(page, 'Bed sheets')).toHaveCount(1);
  await undo(page, 'Bed sheets', 'Undo removal');
  await expect(trackerHistory(page, 'Bed sheets')).toHaveText(listed);

  await page.getByRole('button', { name: 'Delete Bed sheets' }).click();
  await expect(tracker(page, 'Bed sheets')).toHaveCount(0);
  await page.getByRole('button', { name: 'Restore Bed sheets' }).click();
  await expect(tracker(page, 'Bed sheets')).toContainText('fresh');
  await addTracker(page, 'Gutters', 30);
  await expect(tracker(page, 'Gutters')).toContainText('neverLogged');
  await page.getByRole('button', { name: 'Delete Gutters' }).click();
  await expect(syncStatus(page)).toHaveText('Offline · 10 unsaved');

  await page.reload();
  await expect(trackerHistory(page, 'Bed sheets')).toHaveText(listed, {
    timeout: APP_LOAD_TIMEOUT,
  });
  await expect(page.getByRole('button', { name: 'Restore Gutters' })).toBeVisible();
  const shown = await shownRows(page, 'completions');

  await reconnect();
  await expectSynced(page, account);
  expect(await completions(page, account)).toEqual([
    `${daysAgo(20)} for null`,
    `${daysAgo(0)} for ${daysAgo(6)}`,
  ]);
  // What the device made of it, the server did: but for when it received it.
  const key = ({ id, trackerId, completedOn, completedAt, dueOn, initial }: (typeof shown)[0]) =>
    JSON.stringify([id, trackerId, completedOn, completedAt, dueOn, initial]);
  expect(shown.map(key).sort()).toEqual(
    (await serverRows(page.request, account, 'completions')).map(key).sort(),
  );
  await expect(trackerHistory(page, 'Bed sheets')).toHaveText(listed);
});

test('what a device shows of a history is what the server makes of it', async ({
  page,
  context,
}) => {
  const account = await signUp(page, ZONE);
  await openTrackers(page);
  await expectStored(page, 'homes', 1);
  const reconnect = await disconnect(context);
  // Backdates, edits, removals and their undos, on both kinds of schedule, across an edit of it.
  await page.evaluate(async () => {
    const trackers = await import(/* @vite-ignore */ '/src/lib/trackers.ts');
    const { complete, editCompletion, removeCompletion, restoreCompletion } = await import(
      /* @vite-ignore */ '/src/lib/completions.ts'
    );
    const days = (every: number) => ({
      scheduleType: 'relative',
      schedule: { every, unit: 'day' },
    });
    const weekly = (weekdays: number[], changes: object) => ({
      scheduleType: 'fixed_calendar',
      schedule: {
        frequency: 'weekly',
        interval: 1,
        anchor: '2026-01-01',
        startsOn: '2026-01-01',
        earlyDays: null,
        lateDays: null,
        weekdays,
        ...changes,
      },
    });
    for (const [from, to] of [
      [days(14), days(5)],
      [weekly([0], {}), weekly([0], { lateDays: 1 })],
    ]) {
      const id = trackers.createTracker({ ...from, name: 'Tracker' }, '2026-09-01');
      const on = (day: string, note?: string) => complete(id, { on: day }, note);
      const [first, third, second] = ['2026-09-06', '2026-10-02', '2026-09-22'].map((day) =>
        on(day),
      );
      on('2026-09-22', 'Again');
      trackers.rescheduleTracker(id, to);
      const removal = removeCompletion(second);
      editCompletion(third, { done: { on: '2026-10-05' }, note: 'Moved' });
      restoreCompletion(removal);
      restoreCompletion(removeCompletion(first));
      editCompletion(third, { done: { at: new Date('2026-09-20T11:59:00.000Z') } });
      complete(id);
    }
  });
  const judged = (rows: Record<string, unknown>[]) =>
    rows
      .map(({ id, trackerId, completedOn, completedAt, dueOn, outsideWindow, note }) =>
        JSON.stringify([trackerId, id, completedOn, completedAt, dueOn, outsideWindow, note]),
      )
      .sort();
  const shown = judged(await shownRows(page, 'completions'));
  expect(shown).toHaveLength(12);
  await reconnect();
  await expectSynced(page, account);
  expect(judged(await serverRows(page.request, account, 'completions'))).toEqual(shown);
});

test('every write whose answer was lost is sent again, and an undo stays undone', async ({
  page,
  context,
}) => {
  const account = await signUp(page, ZONE);
  await openTrackers(page);
  const lost = new Set<string>();
  await context.route(/\/api\/trackers/, async (route) => {
    // Each kind of write reaches the server, which commits it, and its answer never comes back.
    const request = route.request();
    const kind = `${request.method()} ${new URL(request.url()).pathname.replace(/[0-9a-f-]{36}/g, ':id')}`;
    if (lost.has(kind)) return route.continue();
    lost.add(kind);
    await route.fetch();
    await route.abort('connectionreset');
  });
  await addTracker(page, 'Bed sheets', 14, daysAgo(20));
  await completeTracker(page, 'Bed sheets');
  await undo(page, 'Bed sheets', 'Undo');
  await completeTracker(page, 'Bed sheets');
  await removeFirst(page, 'Bed sheets');
  await undo(page, 'Bed sheets', 'Undo removal');
  await page.getByRole('button', { name: 'Delete Bed sheets' }).click();
  await page.getByRole('button', { name: 'Restore Bed sheets' }).click();
  await expectSynced(page, account);
  expect([...lost].sort()).toEqual([
    'DELETE /api/trackers/:id/completions/:id',
    'PATCH /api/trackers/:id',
    'POST /api/trackers',
    'POST /api/trackers/:id/completions',
  ]);
  expect(await completions(page, account)).toEqual([
    `${daysAgo(20)} for null`,
    `${daysAgo(0)} for ${daysAgo(6)}`,
  ]);
  await expect(trackerHistory(page, 'Bed sheets')).toHaveCount(2);
  await expect(page.getByText('A change could not be saved')).toHaveCount(0);
});

test('two devices that complete one tracker offline keep both, for one due date', async ({
  page,
  browser,
}) => {
  const account = await signUp(page, ZONE);
  await openTrackers(page);
  await addTracker(page, 'Bed sheets', 14, daysAgo(20));
  await expectSynced(page, account);
  const other = await browser.newContext({ storageState: await page.context().storageState() });
  const tablet = await other.newPage();
  await tablet.goto('/trackers');
  await expect(tracker(tablet, 'Bed sheets')).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
  await expect(trackerHistory(tablet, 'Bed sheets')).toHaveCount(1);

  const devices = [page, tablet];
  const reconnects = [];
  for (const device of devices) {
    reconnects.push(await disconnect(device.context()));
    await completeTracker(device, 'Bed sheets');
    await expect(trackerHistory(device, 'Bed sheets')).toHaveCount(2);
  }
  await Promise.all(reconnects.map((reconnect) => reconnect()));
  for (const device of devices) {
    await expectSynced(device, account);
    await expect(trackerHistory(device, 'Bed sheets')).toHaveText([
      `${daysAgo(0)}, for ${daysAgo(6)}, again that day`,
      `${daysAgo(0)}, for ${daysAgo(6)}`,
      `${daysAgo(20)}, Last Done`,
    ]);
  }

  // Each undoes its own, at once. Neither takes the other's, and neither comes back.
  await Promise.all(devices.map((device) => undo(device, 'Bed sheets', 'Undo')));
  for (const device of devices) {
    await expectSynced(device, account);
    await expect(trackerHistory(device, 'Bed sheets')).toHaveText([`${daysAgo(20)}, Last Done`]);
  }
  await other.close();
});

test('a completion made offline is kept by a tracker deleted elsewhere, unless for good', async ({
  page,
  context,
}) => {
  const account = await signUp(page, ZONE);
  await openTrackers(page);
  await addTracker(page, 'Bed sheets', 14, daysAgo(20));
  await addTracker(page, 'Gutters', 14, daysAgo(20));
  await expectSynced(page, account);
  const ids = new Map(
    (await serverRows(page.request, account, 'trackers')).map(({ id, name }) => [name, id]),
  );
  const reconnect = await disconnect(context);
  for (const name of ['Bed sheets', 'Gutters']) await completeTracker(page, name);
  for (const [, id] of ids) {
    const deleted = await page.request.patch(`/api/trackers/${id}`, {
      headers: account.headers,
      data: { deleted: true },
    });
    expect(deleted.ok()).toBeTruthy();
  }
  const removed = await page.request.delete(`/api/trackers/${ids.get('Gutters')}`, {
    headers: account.headers,
  });
  expect(removed.ok()).toBeTruthy();

  await reconnect();
  await expect(page.getByText('It was deleted on another device.')).toBeVisible({
    timeout: SYNC_TIMEOUT,
  });
  await expectSynced(page, account);
  await expect(tracker(page, 'Gutters')).toHaveCount(0);
  await page.getByRole('button', { name: 'Restore Bed sheets' }).click();
  await expect(trackerHistory(page, 'Bed sheets')).toHaveText([
    `${daysAgo(0)}, for ${daysAgo(6)}`,
    `${daysAgo(20)}, Last Done`,
  ]);
  await expectSynced(page, account);
});

test('primary and secondary tags of trackers are set offline, and are cleared when they are deleted', async ({
  page,
  context,
}) => {
  const account = await signUp(page, ZONE);
  await openTrackers(page);
  await addTracker(page, 'Bed sheets', 14);
  await addTracker(page, 'Gutters', 30);
  await page.getByRole('button', { name: 'Delete Gutters' }).click();
  await addTag(page, 'Bedroom');
  await expectTags(page, account, ['Bedroom']);
  await expectSynced(page, account);

  const reconnect = await disconnect(context);
  await page.evaluate(async () => {
    const collections = await import(/* @vite-ignore */ '/src/lib/collections.ts');
    const { updateTracker } = await import(/* @vite-ignore */ '/src/lib/trackers.ts');
    const tags = await import(/* @vite-ignore */ '/src/lib/tags.ts');
    const [tag] = collections.tagsCollection.keys();
    const [kept, renamed, deleted] = ['Upstairs', 'Quik', 'Gone'].map((name) =>
      tags.createTag(name),
    );
    for (const id of [...collections.trackersCollection.keys()]) {
      updateTracker(id, { primaryTagId: tag, notes: [{ type: 'paragraph', content: [] }] });
      for (const tagId of [kept, renamed, deleted]) tags.setSecondaryTag(id, tagId, true);
      tags.setSecondaryTag(id, kept, false);
    }
    tags.updateTag(renamed, { name: 'Quick' });
    tags.deleteTag(deleted);
  });
  await reconnect();
  await expectSynced(page, account);
  const rows = async () => {
    const [trackers, tags, links] = await Promise.all(
      (['trackers', 'tags', 'trackerTags'] as const).map((collection) =>
        serverRows(page.request, account, collection),
      ),
    );
    return {
      hasPrimary: trackers.map(({ primaryTagId }) => primaryTagId !== null),
      tags: tags.map(({ name }) => String(name)).sort(),
      links: links.length,
    };
  };
  expect(await rows()).toEqual({
    hasPrimary: [true, true],
    tags: ['Bedroom', 'Quick', 'Upstairs'],
    links: 2,
  });

  // The deleted tracker's is cleared too, so restoring it names nothing that is gone.
  await deleteTag(page, 'Bedroom');
  await expectSynced(page, account);
  expect(await rows()).toMatchObject({ hasPrimary: [false, false] });
  await openTrackers(page);
  await page.getByRole('button', { name: 'Restore Gutters' }).click();
  await expectSynced(page, account);
});

test('an offline branch delete replays against the current tree', async ({ page, context }) => {
  const account = await signUp(page, ZONE);
  await openTrackers(page);
  const { child, trackerId } = await page.evaluate(async () => {
    const { createTag, setPrimaryTag, setSecondaryTag } = await import(
      /* @vite-ignore */ '/src/lib/tags.ts'
    );
    const { createTracker } = await import(/* @vite-ignore */ '/src/lib/trackers.ts');
    const root = createTag('Kitchen');
    const child = createTag('Filters', { parentId: root });
    const trackerId = createTracker(
      { name: 'Cartridge', scheduleType: 'relative', schedule: { every: 30, unit: 'day' } },
      null,
    );
    setPrimaryTag(trackerId, child);
    setSecondaryTag(trackerId, child, true);
    return { child, trackerId };
  });
  await expectSynced(page, account);
  // The optimistic rows can already match the server while the assignment is still streaming.
  // Go offline after SQLite has saved every shape this deletion changes.
  await Promise.all([
    expectStored(page, 'tags', 2),
    expectStored(page, 'trackers', 1),
    expectStored(page, 'trackerTags', 1),
  ]);
  const reconnect = await disconnect(context);
  page.once('dialog', (dialog) => dialog.accept());
  await deleteTag(page, 'Kitchen');
  expect(await shownRows(page, 'tags')).toEqual([]);
  expect(await shownRows(page, 'trackerTags')).toEqual([]);
  expect(await shownRows(page, 'trackers')).toMatchObject([{ id: trackerId, primaryTagId: null }]);
  await expect(syncStatus(page)).toHaveText('Offline · 1 unsaved');
  await page.reload();
  await openTrackers(page);
  await expect(syncStatus(page)).toHaveText('Offline · 1 unsaved');

  // Another device moves the child out of the deleted branch before replay.
  const moved = await page.request.patch(`/api/tags/${child}`, {
    headers: account.headers,
    data: { parentId: null },
  });
  expect(moved.ok()).toBe(true);
  await reconnect();
  await expectTags(page, account, ['Filters']);
  await expectSynced(page, account);
  expect(await shownRows(page, 'tags')).toMatchObject([{ id: child, parentId: null }]);
  expect(await shownRows(page, 'trackers')).toMatchObject([{ id: trackerId, primaryTagId: child }]);
  expect(await shownRows(page, 'trackerTags')).toEqual([{ trackerId, tagId: child }]);
});
