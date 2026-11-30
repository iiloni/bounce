// The built web app in a browser: what the development server cannot show, since it has no
// service worker and sends no content security policy. Run by `production-smoke.mjs`; set
// E2E_FIREFOX=1 to repeat it in Firefox.
import assert from 'node:assert/strict';
import { createServer, request as forward } from 'node:http';
import { chromium, firefox } from '@playwright/test';

const PROTOCOL = { 'X-Bounce-Protocol': '1' };

/**
 * Stands between the browser and the server, which it can cut off, whose answers it can lose and
 * which it can make look like a newer build. On localhost, where browsers allow service workers.
 */
async function startProxy(upstream, origin) {
  const proxy = {
    /** 'up', 'no api' (the app's files still load) or 'down'. */
    connection: 'up',
    newBuild: false,
    newBuildId: null,
    protocol: null,
    /** Set to have the next request of this method reach the server and its answer lost. */
    lose: null,
    lost: 0,
  };
  const server = createServer((incoming, outgoing) => {
    const path = incoming.url.split('?')[0];
    const isApi = path.startsWith('/api/');
    if (proxy.connection === 'down' || (proxy.connection === 'no api' && isApi))
      return incoming.socket.destroy();
    if (proxy.protocol && isApi) {
      const blocked = path !== '/api/compatibility';
      outgoing.writeHead(blocked ? 426 : 200, { 'content-type': 'application/json' });
      outgoing.end(
        JSON.stringify(
          blocked
            ? { code: 'INCOMPATIBLE_PROTOCOL', error: 'Update', protocol: proxy.protocol }
            : proxy.protocol,
        ),
      );
      return;
    }
    const headers = { ...incoming.headers, 'accept-encoding': 'identity' };
    if (headers.origin) headers.origin = origin;
    const sent = forward(
      new URL(incoming.url, upstream),
      { method: incoming.method, headers },
      async (answer) => {
        const chunks = [];
        const rewrite =
          proxy.newBuild && ['/', '/index.html', '/sw.js', '/build.json'].includes(path);
        const lose = proxy.lose === incoming.method && isApi;
        if (!rewrite && !lose) {
          outgoing.writeHead(answer.statusCode, answer.headers);
          answer.pipe(outgoing);
          return;
        }
        if (lose) proxy.lose = null;
        for await (const chunk of answer) chunks.push(chunk);
        if (lose) {
          proxy.lost++;
          outgoing.destroy();
          return;
        }
        let body = Buffer.concat(chunks).toString();
        if (path === '/sw.js')
          body =
            body.replace(/("?revision"?:")[^"]*("[^}]*"?url"?:"index\.html")/, '$1new$2') +
            '\n//new';
        else if (path === '/build.json') {
          if (proxy.newBuildId) body = JSON.stringify({ id: proxy.newBuildId });
        } else body = body.replace('<title>Bounce</title>', '<title>New Bounce</title>');
        const { 'content-length': _length, ...rest } = answer.headers;
        outgoing.writeHead(answer.statusCode, rest);
        outgoing.end(body);
      },
    );
    sent.on('error', () => outgoing.destroy());
    outgoing.on('close', () => sent.destroy());
    incoming.pipe(sent);
  });
  await new Promise((listening) => server.listen(0, '127.0.0.1', listening));
  return Object.assign(proxy, {
    base: `http://localhost:${server.address().port}`,
    stop: () => {
      server.closeAllConnections();
      server.close();
    },
  });
}

async function until(what, check, timeout = 45_000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const result = await check().catch(() => false);
    if (result) return result;
    if (Date.now() > deadline) throw new Error(`Timed out: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

/** A collection as the server streams it to this account. */
async function shapeRows(upstream, shape, token) {
  const rows = new Map();
  let query = { offset: '-1' };
  for (;;) {
    const response = await fetch(`${upstream}/api/shapes/${shape}?${new URLSearchParams(query)}`, {
      headers: { ...PROTOCOL, Authorization: `Bearer ${token}` },
    });
    assert.equal(response.status, 200);
    for (const { key, value, headers } of await response.json()) {
      if (!key) continue;
      if (headers.operation === 'delete') rows.delete(key);
      else rows.set(key, { ...rows.get(key), ...value });
    }
    if (response.headers.has('electric-up-to-date')) return [...rows.values()];
    query = {
      offset: response.headers.get('electric-offset'),
      handle: response.headers.get('electric-handle'),
    };
  }
}

async function check(browserType, { upstream, origin, join }) {
  const signedUp = await join(`offline-${browserType.name()}`);
  const { user } = await signedUp.json();
  const token = signedUp.headers.get('set-auth-token');
  const names = async () =>
    (await shapeRows(upstream, 'categories', token)).map(({ name }) => name).sort();
  const proxy = await startProxy(upstream, origin);
  const browser = await browserType.launch();
  const context = await browser.newContext({
    baseURL: proxy.base,
    storageState: {
      cookies: [],
      origins: [
        {
          origin: proxy.base,
          localStorage: [
            { name: 'bounce-auth-token', value: token },
            { name: 'bounce-user', value: JSON.stringify(user) },
          ],
        },
      ],
    },
  });
  const violations = [];
  const watch = (page) =>
    page.on('console', (message) => {
      const text = message.text();
      // Zod tries whether it may compile its schemas and does without; only Firefox says so.
      if (/content.security.policy/i.test(text) && !/JavaScript eval/.test(text))
        violations.push(text);
    });
  const open = async () => {
    const page = await context.newPage();
    watch(page);
    await page.goto('/');
    return page;
  };
  const shown = (page, text) => page.getByText(text, { exact: true }).waitFor();
  const add = async (page, name) => {
    await page.getByLabel('New category').fill(name);
    await page.getByRole('button', { name: 'Add' }).click();
    await shown(page, name);
  };
  let page;
  try {
    page = await open();
    await shown(page, 'Time zone: UTC');
    // It is in charge of the page only once its cache is complete.
    await page.evaluate(() => navigator.serviceWorker.ready);
    await until('the service worker controls the page', () =>
      page.evaluate(() => Boolean(navigator.serviceWorker.controller)),
    );
    await add(page, 'Kitchen');
    await until('a write reaches the server', async () => (await names()).includes('Kitchen'));
    await shown(page, 'Kitchen');
    const files = await page.evaluate(async () => {
      const found = [];
      for await (const name of (await navigator.storage.getDirectory()).keys()) found.push(name);
      return found;
    });
    assert.ok(files.includes(`bounce-${user.id}.sqlite`), `a device database: ${files}`);
    // Streamed rows are shown before they are stored.
    await page.waitForTimeout(3000);

    // The server goes away: the app opens from its cache, with its rows, and takes changes.
    proxy.connection = 'down';
    await page.reload();
    await shown(page, 'Kitchen');
    await shown(page, 'Time zone: UTC');
    await add(page, 'Garden');
    await add(page, 'Attic');
    await page.getByRole('button', { name: 'Delete Attic' }).click();
    await page.getByRole('button', { name: 'Rename Kitchen' }).click();
    await page.getByLabel('Name of Kitchen').fill('Pantry');
    await page.getByRole('button', { name: 'Save' }).click();
    await page.getByRole('status').getByText('Offline · 4 unsaved').waitFor();
    // As a closed and reopened app, not only a reloaded page.
    await page.close();
    page = await open();
    for (const text of ['Pantry', 'Garden']) await shown(page, text);
    assert.equal(await page.getByText('Attic', { exact: true }).count(), 0);
    await page.getByRole('status').getByText('Offline · 4 unsaved').waitFor();

    // It comes back, and loses the answer to the first write: that one is sent again.
    proxy.lose = 'POST';
    proxy.connection = 'up';
    await until('the queue reaches the server', async () => {
      const found = await names();
      return found.join() === 'Garden,Pantry';
    });
    assert.equal(proxy.lost, 1);
    await until(
      'nothing is left to send',
      async () => (await page.getByRole('status').count()) === 0,
    );
    assert.deepEqual(await names(), ['Garden', 'Pantry']);

    // A new build: the page stays on the old one until asked, then keeps what is queued.
    proxy.connection = 'no api';
    proxy.newBuild = true;
    proxy.newBuildId = '00000000-0000-4000-8000-000000000002';
    await add(page, 'Cellar');
    await page.reload();
    await page.getByRole('dialog', { name: 'App update available' }).waitFor();
    assert.equal(await page.title(), 'Bounce');
    await page.evaluate(() => {
      window.oldPage = true;
    });
    proxy.newBuildId = null;
    const reloaded = page.waitForEvent('load');
    await page.getByRole('button', { name: 'Reload to update' }).click();
    await reloaded;
    await shown(page, 'Cellar');
    assert.equal(await page.title(), 'New Bounce');
    assert.equal(await page.evaluate(() => window.oldPage), undefined);
    proxy.connection = 'up';
    await until('a write made before the update', async () => (await names()).includes('Cellar'));

    // A server this build cannot speak to: nothing is sent, shown as such and lost.
    proxy.protocol = { min: 2, max: 2 };
    await page.reload();
    await page.getByRole('alert').getByText('This page is older than the Bounce server').waitFor();
    await add(page, 'Shed');
    await page.waitForTimeout(1500);
    await page.reload();
    await shown(page, 'Shed');
    proxy.protocol = null;
    await page.reload();
    await until('a write made before the server was updated', async () =>
      (await names()).includes('Shed'),
    );
    assert.deepEqual(await names(), ['Cellar', 'Garden', 'Pantry', 'Shed']);
    assert.deepEqual(violations, []);
    console.log(
      `PASS: offline start, writes and updates in ${browserType.name()} ${browser.version()}.`,
    );
  } catch (error) {
    if (page && !page.isClosed()) console.error(await page.locator('body').innerText());
    console.error(violations);
    throw error;
  } finally {
    await browser.close();
    proxy.stop();
  }
}

export async function checkOffline(server) {
  await check(chromium, server);
  if (process.env.E2E_FIREFOX === '1') await check(firefox, server);
}
