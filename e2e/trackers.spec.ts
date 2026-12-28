import { addDays, dateInZone } from '../packages/shared/src/engine/dates.ts';
import { expect, type Locator, type Page, test } from './fixtures';
import {
  APP_LOAD_TIMEOUT,
  addTag,
  addTracker,
  bounceTracker,
  deleteTag,
  disconnect,
  dockPanel,
  expectAgreement,
  expectStored,
  expectTags,
  historyEntries,
  openTrackerDetail,
  openTrackers,
  restoreTrackerFromCatalog,
  SYNC_TIMEOUT,
  serverRows,
  shownRows,
  signUp,
  syncStatus,
  type TestAccount,
  tracker,
  trackerDetail,
} from './helpers';

/** The zone of the tests' homes, where midnight is hours away. */
const ZONE = new Date().getUTCHours() < 18 ? 'UTC' : 'Pacific/Fiji';

/** The date there some days before today. */
const daysAgo = (days: number) => addDays(dateInZone(new Date(), ZONE), -days);

const completions = async (page: Page, account: TestAccount) =>
  (await serverRows(page.request, account, 'completions'))
    .map(({ completedOn, dueOn }) => `${completedOn} for ${dueOn}`)
    .sort();

/**
 * Completes a tracker from its open view. A second tap within a second is taken for the first
 * (`lib/bounce.ts`), so each waits that out.
 */
async function bounceIn(detail: Locator) {
  await detail.page().waitForTimeout(1000);
  await detail.getByRole('button', { name: 'Bounce', exact: true }).click();
}
/** Undoes the last thing the view did, from its toast. */
const undoIn = (detail: Locator) =>
  detail
    .page()
    .locator('[data-sonner-toast][data-index="0"]')
    .getByRole('button', { name: 'Undo', exact: true })
    .click();

/** Removes the latest entry of an open detail's history. */
async function removeLatest(page: Page, detail: Locator) {
  await historyEntries(detail).first().getByRole('button').click();
  const edit = dockPanel(detail, 'Edit entry');
  await edit.getByRole('button', { name: 'Remove entry' }).click();
  await expect(edit).toBeHidden();
}

/** Opens a tracker's detail from Trackers, and returns it. */
async function openDetail(page: Page, name: string) {
  await openTrackerDetail(page, name);
  const detail = trackerDetail(page, name);
  await expect(detail).toBeVisible();
  return detail;
}

/** Deletes a tracker from its detail, which closes as it goes. */
async function deleteFromDetail(page: Page, name: string) {
  const detail = await openDetail(page, name);
  await detail.getByRole('button', { name: 'Delete tracker' }).click();
  await expect(detail).toBeHidden();
}

/** Waits until everything a page did has reached the server and come back. */
async function expectSynced(page: Page, account: TestAccount) {
  await expect(syncStatus(page)).toHaveCount(0, { timeout: SYNC_TIMEOUT });
  await expectAgreement(page, account);
}

/**
 * Connects a page again that completed Bed sheets once offline, and checks that the server made
 * of its history what the device had: but for when it received it.
 */
async function expectArrival(page: Page, account: TestAccount, reconnect: () => Promise<void>) {
  const shown = await shownRows(page, 'completions');
  await reconnect();
  await expectSynced(page, account);
  expect(await completions(page, account)).toEqual([
    `${daysAgo(20)} for null`,
    `${daysAgo(0)} for ${daysAgo(6)}`,
  ]);
  const key = ({ id, trackerId, completedOn, completedAt, dueOn, initial }: (typeof shown)[0]) =>
    JSON.stringify([id, trackerId, completedOn, completedAt, dueOn, initial]);
  expect(shown.map(key).sort()).toEqual(
    (await serverRows(page.request, account, 'completions')).map(key).sort(),
  );
}

// Three tests, because the outbox waits twice as long after each failed try, also over a reload:
// each is offline only briefly between its first change and its reload.
test('a tracker’s history made offline is kept over a reload, and arrives as it was shown', async ({
  page,
  context,
}) => {
  const account = await signUp(page, ZONE);
  await openTrackers(page);
  await addTracker(page, 'Bed sheets', 14, daysAgo(20));
  await expectSynced(page, account);
  await Promise.all([
    expectStored(page, 'homes', 1),
    expectStored(page, 'trackers', 1),
    expectStored(page, 'completions', 1),
  ]);
  const reconnect = await disconnect(context);

  await expect(tracker(page, 'Bed sheets')).toContainText('6d overdue');
  const detail = await openDetail(page, 'Bed sheets');
  const entries = historyEntries(detail);
  await expect(entries).toHaveText([/Last done, entered with the tracker/]);

  await bounceIn(detail);
  await expect(detail.getByText('In 14d', { exact: true })).toBeVisible();
  await undoIn(detail);
  await expect(detail.getByText('6d overdue', { exact: true })).toBeVisible();
  await expect(entries).toHaveCount(1);

  await bounceIn(detail);
  await expect(entries).toHaveCount(2);
  await removeLatest(page, detail);
  await expect(entries).toHaveCount(1);
  await undoIn(detail);
  await expect(entries).toHaveCount(2);

  await expect(tracker(page, 'Bed sheets')).toContainText('In 14d');
  await expect(syncStatus(page)).toHaveText('Offline · 5 unsaved');

  await page.reload();
  await expect(tracker(page, 'Bed sheets')).toContainText('In 14d', {
    timeout: APP_LOAD_TIMEOUT,
  });
  // The tracker is still open. On a phone it covers the page, so its card can't be tapped.
  await expect(entries).toHaveCount(2);

  await expectArrival(page, account, reconnect);
  await expect(entries).toHaveCount(2);
});

test('a tracker made and deleted offline stays deleted over a reload, among changes to another', async ({
  page,
  context,
}) => {
  const account = await signUp(page, ZONE);
  await openTrackers(page);
  await addTracker(page, 'Bed sheets', 14, daysAgo(20));
  await expectSynced(page, account);
  await Promise.all([
    expectStored(page, 'homes', 1),
    expectStored(page, 'trackers', 1),
    expectStored(page, 'completions', 1),
  ]);
  const reconnect = await disconnect(context);

  await addTracker(page, 'Gutters', 30);
  await expect(tracker(page, 'Gutters')).toContainText('Not logged yet');
  await bounceTracker(page, 'Bed sheets');
  await expect(tracker(page, 'Bed sheets')).toContainText('In 14d');
  // On a phone the toast is over the detail's buttons.
  await page.getByRole('button', { name: 'Close toast' }).first().click();
  await deleteFromDetail(page, 'Gutters');
  await expect(tracker(page, 'Gutters')).toHaveCount(0);
  await expect(syncStatus(page)).toHaveText('Offline · 3 unsaved');

  await page.reload();
  await expect(tracker(page, 'Bed sheets')).toContainText('In 14d', {
    timeout: APP_LOAD_TIMEOUT,
  });
  await expect(tracker(page, 'Gutters')).toHaveCount(0);
  await page.getByRole('button', { name: /^Deleted/ }).click();
  await expect(page.getByRole('button', { name: 'Restore Gutters' })).toBeVisible();

  await expectArrival(page, account, reconnect);
  await expect(tracker(page, 'Gutters')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Restore Gutters' })).toBeVisible();
});

test('a tracker made offline can be deleted, restored and completed before a reload', async ({
  page,
  context,
}) => {
  const account = await signUp(page, ZONE);
  await openTrackers(page);
  await expectStored(page, 'homes', 1);
  const reconnect = await disconnect(context);

  await addTracker(page, 'Bed sheets', 14, daysAgo(20));
  await expect(tracker(page, 'Bed sheets')).toContainText('6d overdue');
  await deleteFromDetail(page, 'Bed sheets');
  await expect(tracker(page, 'Bed sheets')).toHaveCount(0);
  await restoreTrackerFromCatalog(page, 'Bed sheets');
  await expect(tracker(page, 'Bed sheets')).toContainText('6d overdue');
  await bounceTracker(page, 'Bed sheets');
  await expect(tracker(page, 'Bed sheets')).toContainText('In 14d');
  await expect(syncStatus(page)).toHaveText('Offline · 4 unsaved');

  await page.reload();
  await expect(tracker(page, 'Bed sheets')).toContainText('In 14d', {
    timeout: APP_LOAD_TIMEOUT,
  });

  await expectArrival(page, account, reconnect);
  await expect(historyEntries(await openDetail(page, 'Bed sheets'))).toHaveCount(2);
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
  const detail = await openDetail(page, 'Bed sheets');
  const entries = historyEntries(detail);
  await bounceIn(detail);
  await undoIn(detail);
  await expect(entries).toHaveCount(1);
  await bounceIn(detail);
  await expect(entries).toHaveCount(2);
  // Left there, the toast would come forward again after the next Undo, on a phone over Delete
  // just as it is tapped.
  const toasts = page.locator('[data-sonner-toast]');
  await toasts.getByRole('button', { name: 'Close toast' }).click();
  await removeLatest(page, detail);
  await undoIn(detail);
  await expect(entries).toHaveCount(2);
  await expect(toasts).toHaveCount(0);
  await detail.getByRole('button', { name: 'Delete tracker' }).click();
  await expect(detail).toBeHidden();
  await restoreTrackerFromCatalog(page, 'Bed sheets');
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
  await expect(historyEntries(await openDetail(page, 'Bed sheets'))).toHaveCount(2);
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

  const devices = [page, tablet];
  const details: Locator[] = [];
  const reconnects = [];
  for (const device of devices) {
    const detail = await openDetail(device, 'Bed sheets');
    details.push(detail);
    await expect(historyEntries(detail)).toHaveCount(1);
    reconnects.push(await disconnect(device.context()));
    await bounceIn(detail);
    await expect(historyEntries(detail)).toHaveCount(2);
  }
  await Promise.all(reconnects.map((reconnect) => reconnect()));
  for (const [index, device] of devices.entries()) {
    await expectSynced(device, account);
    await expect(historyEntries(details[index]!)).toHaveCount(3);
  }
  expect(await completions(page, account)).toEqual([
    `${daysAgo(20)} for null`,
    `${daysAgo(0)} for ${daysAgo(6)}`,
    `${daysAgo(0)} for ${daysAgo(6)}`,
  ]);

  // Each undoes its own, at once. Neither takes the other's, and neither comes back.
  await Promise.all(details.map((detail) => undoIn(detail)));
  for (const [index, device] of devices.entries()) {
    await expectSynced(device, account);
    await expect(historyEntries(details[index]!)).toHaveCount(1);
  }
  expect(await completions(page, account)).toEqual([`${daysAgo(20)} for null`]);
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
  for (const name of ['Bed sheets', 'Gutters']) {
    await tracker(page, name)
      .getByRole('button', { name: `Bounce ${name}`, exact: true })
      .click();
    await expect(tracker(page, name)).toContainText('In 14d');
  }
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
  await restoreTrackerFromCatalog(page, 'Bed sheets');
  await expect(tracker(page, 'Bed sheets')).toContainText('In 14d');
  await expect(historyEntries(await openDetail(page, 'Bed sheets'))).toHaveCount(2);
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
  await deleteFromDetail(page, 'Gutters');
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
  await restoreTrackerFromCatalog(page, 'Gutters');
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
