// The built web app in a browser: what the development server cannot show, since it has no
// service worker and sends no content security policy. Run by `production-smoke.mjs`; set
// E2E_FIREFOX=1 to repeat it in Firefox.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, X509Certificate } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { request as forward } from 'node:http';
import { constants, createSecureServer } from 'node:http2';
import { tmpdir } from 'node:os';
import { join as joinPath } from 'node:path';
import { chromium, firefox } from '@playwright/test';
import { API_PROTOCOL_HEADER, API_PROTOCOL_VERSION } from '../packages/shared/src/protocol.ts';
import { interruption, requestLimit, until, within } from './production-waits.ts';

const PROTOCOL = { [API_PROTOCOL_HEADER]: String(API_PROTOCOL_VERSION) };

/** A certificate for localhost, and the fingerprint by which Chromium takes it. */
function selfSigned() {
  const directory = mkdtempSync(joinPath(tmpdir(), 'bounce-smoke-'));
  try {
    const [keyFile, certFile] = ['key.pem', 'cert.pem'].map((name) => joinPath(directory, name));
    execFileSync(
      'openssl',
      [
        ...['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes'],
        ...['-days', '2', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost'],
        ...['-keyout', keyFile, '-out', certFile],
      ],
      { stdio: 'pipe' },
    );
    const cert = readFileSync(certFile);
    const publicKey = new X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' });
    return {
      key: readFileSync(keyFile),
      cert,
      fingerprint: createHash('sha256').update(publicKey).digest('base64'),
    };
  } finally {
    rmSync(directory, { recursive: true });
  }
}

/** What HTTP/1.1 says of its connection, and HTTP/2 refuses to send. */
const CONNECTION_HEADERS = ['connection', 'keep-alive', 'transfer-encoding'];

function withoutConnection(headers) {
  return Object.fromEntries(
    Object.entries(headers).filter(
      ([name]) => !name.startsWith(':') && !CONNECTION_HEADERS.includes(name),
    ),
  );
}

/**
 * Stands between the browser and the server, which it can cut off, whose answers it can lose and
 * which it can make look like a newer build. It speaks HTTP/2, as the proxy in front of a server
 * must: over HTTP/1.1 the shapes' long polls use up the browser's six connections. It is on
 * localhost, where browsers allow service workers.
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
  const { fingerprint, ...certificate } = selfSigned();
  const sessions = new Set();
  const server = createSecureServer(certificate, (incoming, outgoing) => {
    const cutOff = () => outgoing.stream.close(constants.NGHTTP2_INTERNAL_ERROR);
    const path = incoming.url.split('?')[0];
    const isApi = path.startsWith('/api/');
    if (proxy.connection === 'down') return incoming.stream.session.destroy();
    // Only the request: the app's files are on the same connection.
    if (proxy.connection === 'no api' && isApi) return cutOff();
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
    const headers = {
      ...withoutConnection(incoming.headers),
      host: incoming.authority,
      'accept-encoding': 'identity',
    };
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
          outgoing.writeHead(answer.statusCode, withoutConnection(answer.headers));
          answer.pipe(outgoing);
          return;
        }
        if (lose) proxy.lose = null;
        for await (const chunk of answer) chunks.push(chunk);
        if (lose) {
          proxy.lost++;
          cutOff();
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
        const { 'content-length': _length, ...rest } = withoutConnection(answer.headers);
        outgoing.writeHead(answer.statusCode, rest);
        outgoing.end(body);
      },
    );
    sent.on('error', cutOff);
    outgoing.on('close', () => sent.destroy());
    incoming.pipe(sent);
  });
  server.on('session', (session) => {
    sessions.add(session);
    session.on('close', () => sessions.delete(session));
  });
  await new Promise((listening) => server.listen(0, '127.0.0.1', listening));
  return Object.assign(proxy, {
    base: `https://localhost:${server.address().port}`,
    fingerprint,
    stop: () => {
      for (const session of sessions) session.destroy();
      server.close();
    },
  });
}

/** A collection as the server streams it to this account. */
async function shapeRows(upstream, shape, token) {
  const rows = new Map();
  let query = { offset: '-1' };
  for (;;) {
    const response = await fetch(`${upstream}/api/shapes/${shape}?${new URLSearchParams(query)}`, {
      headers: { ...PROTOCOL, Authorization: `Bearer ${token}` },
      signal: requestLimit(),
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

/**
 * Push as the built service worker takes it: the settings offer notifications, and in Chromium,
 * which alone can be sent a message through its DevTools protocol, one shows as the account it
 * names.
 */
async function checkPush(browserType, context, page, base, user) {
  if (browserType === chromium) {
    const granting = context.grantPermissions(['notifications']);
    await within('the browser allows notifications', granting);
  }
  await page.goto('/settings/notifications');
  await page.getByRole('heading', { name: 'Notifications on this device' }).waitFor();
  await page.getByRole('switch', { name: 'Notifications' }).waitFor();
  if (browserType !== chromium) return;

  const cdp = await within('the browser opens its DevTools', context.newCDPSession(page));
  const registered = new Promise((resolve) =>
    cdp.on('ServiceWorker.workerRegistrationUpdated', ({ registrations }) => {
      // One whose installation failed stays listed, and a message to it is lost.
      const found = registrations.find(
        ({ scopeURL, isDeleted }) => scopeURL === `${base}/` && !isDeleted,
      );
      if (found) resolve(found.registrationId);
    }),
  );
  await within('the browser watches its service workers', cdp.send('ServiceWorker.enable'));
  const registrationId = await within('the browser names the service worker', registered);
  const message = {
    type: 'test',
    trackerId: null,
    title: 'Smoke test',
    body: 'Hello',
    userId: user.id,
  };
  await within(
    'the browser delivers the push message',
    cdp.send('ServiceWorker.deliverPushMessage', {
      origin: base,
      registrationId,
      data: JSON.stringify(message),
    }),
  );
  const shown = () =>
    within(
      'the service worker lists its notifications',
      page.evaluate(async () =>
        (await (await navigator.serviceWorker.ready).getNotifications()).map(
          ({ title, body, data }) => ({ title, body, data }),
        ),
      ),
    );
  await until('the notification shows', async () => (await shown()).length > 0);
  assert.deepEqual(await shown(), [
    { title: 'Smoke test', body: 'Hello', data: { trackerId: null, userId: user.id } },
  ]);
  await within('the browser closes its DevTools', cdp.detach());
}

/** Whether the browser takes a request for this path to the server without asking the service worker. */
function goesPastWorker(page, path) {
  return until(`the browser's word on ${path}`, () =>
    page.evaluate(async (asked) => {
      await (await fetch(asked)).text();
      const [timing] = performance.getEntriesByName(new URL(asked, location.href).href).slice(-1);
      return timing && { past: timing.workerFinalSourceType === 'network' };
    }, path),
  ).then(({ past }) => past);
}

const NETWORK_CHANGED = 'net::ERR_NETWORK_CHANGED';

/** The requests that failed in this browser, the service worker's own included (in Chromium). */
function watchFailures(context) {
  const seen = new Map();
  const failures = {
    /** Files of the app that were lost because this machine's network changed. */
    lostToNetwork: 0,
    toString: () =>
      [...seen]
        .map(
          ([what, { times, last }]) => `  ${what}${times > 1 ? ` (${times} times)` : ''}, ${last}`,
        )
        .join('\n') || '  none',
  };
  const note = (request, problem) => {
    const by = request.serviceWorker() ? 'service worker' : 'page';
    const what = `${by}: ${request.method()} ${new URL(request.url()).pathname} ${problem}`;
    const times = (seen.get(what)?.times ?? 0) + 1;
    // Moved to the end, so that the latest is last.
    seen.delete(what);
    seen.set(what, { times, last: `last at ${new Date().toISOString()}` });
  };
  context.on('requestfailed', (request) => {
    const problem = request.failure()?.errorText ?? 'failed';
    note(request, problem);
    // The page asks for its data again by itself, but not for its files.
    const isFile = request.serviceWorker() || !['fetch', 'xhr'].includes(request.resourceType());
    if (problem === NETWORK_CHANGED && isFile) failures.lostToNetwork++;
  });
  context.on('response', (response) => {
    if (response.status() >= 400) note(response.request(), response.status());
  });
  return failures;
}

/** The worker of the page, which may itself not answer. */
const workerState = (page) =>
  within(
    'the page tells the state of its service worker',
    page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      if (!registration) return 'not registered, or its installation failed';
      const states = ['installing', 'waiting', 'active']
        .filter((slot) => registration[slot])
        .map((slot) => `${slot}: ${registration[slot].state}`);
      const controls = navigator.serviceWorker.controller ? 'controls' : 'does not control';
      return `${states.join(', ') || 'registered without a worker'}; ${controls} the page`;
    }),
    5000,
  ).catch((error) => `unknown: ${error.message}`);

/** What there is to know about a step that failed. */
async function explain(error, { context, failures }) {
  const lines = [`Failed step: ${error.message}`];
  for (const page of context?.pages() ?? []) {
    const worker = await workerState(page);
    const shown = await page
      .locator('body')
      .innerText({ timeout: 5000 })
      .catch((unread) => `unknown: ${unread.message}`);
    lines.push(`Page: ${page.url()}`, `Service worker: ${worker}`, `Shown: ${shown}`);
  }
  lines.push('Failed requests:', String(failures));
  return lines.join('\n');
}

/** A browser that does not close must neither hold up the run nor hide why it failed. */
async function closeBrowser(browser) {
  await Promise.race([
    browser.close(),
    new Promise((resolve) => setTimeout(resolve, 15_000).unref()),
  ]).catch(() => {});
}

/** The home's zone on its settings page, which is not the device's. */
async function checkHome(page) {
  const pages = page.getByRole('navigation', { name: 'Settings pages' });
  await pages.getByRole('link', { name: 'Home', exact: true }).click();
  await page
    .getByRole('region', { name: 'Time zone' })
    .getByText('UTC (GMT)', { exact: true })
    .waitFor();
  await pages.getByRole('link', { name: 'Tags', exact: true }).click();
}

/**
 * The service worker is in charge of the page only once its cache is complete. Asked again and
 * again: `navigator.serviceWorker.ready` never settles when the installation fails.
 */
const worksOffline = (page) =>
  until('the service worker is installed and controls the page', () =>
    page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      return Boolean(registration?.active && navigator.serviceWorker.controller);
    }),
  );

const OPENINGS = 3;

/**
 * Opens the tags' settings and waits until they work offline. When another program changes this
 * machine's network, as Docker does for each stack, Chromium drops what it is downloading. One lost
 * file fails the worker's installation, which the page does not try again. So then, and only then,
 * the page is opened again. In a new context: in the old one, Chromium can leave the next
 * registration without an answer.
 */
async function openUntilOffline(browsing, prepare) {
  for (let opening = 1; ; opening++) {
    await browsing.openContext();
    const page = await within('the browser opens a page', browsing.context.newPage());
    prepare(page);
    try {
      await page.goto('/settings/tags');
      await checkHome(page);
      await worksOffline(page);
      return page;
    } catch (error) {
      const lost = browsing.failures.lostToNetwork;
      if (interruption.signal.aborted || !lost || opening === OPENINGS) throw error;
      console.log(
        `The network of this machine changed while the app loaded: ${lost} of its files failed with ${NETWORK_CHANGED}. Opening the page again (${opening + 1} of ${OPENINGS}).\n${await explain(error, browsing)}`,
      );
      await within('the browser closes the context', browsing.context.close());
    }
  }
}

async function check(browserType, { upstream, origin, join }) {
  const signedUp = await join(`offline-${browserType.name()}`);
  const { user } = await signedUp.json();
  const token = signedUp.headers.get('set-auth-token');
  const names = async () =>
    (await shapeRows(upstream, 'tags', token)).map(({ name }) => name).sort();
  const proxy = await startProxy(upstream, origin);
  interruption.signal.throwIfAborted();
  // Chromium lets no service worker in by `ignoreHTTPSErrors` alone; Firefox knows no such option.
  const browser = await browserType.launch({
    // Playwright's own handler for Ctrl-C ends this process before the stack is removed.
    handleSIGINT: false,
    handleSIGTERM: false,
    ...(browserType === chromium && {
      // Chromium itself rather than its headless shell, which turns every notification down.
      channel: 'chromium',
      args: [`--ignore-certificate-errors-spki-list=${proxy.fingerprint}`],
    }),
  });
  // Ends the waits that are Playwright's.
  interruption.signal.addEventListener('abort', () => void closeBrowser(browser), { once: true });
  const settings = {
    baseURL: proxy.base,
    // Keep the device's zone distinct from the home's UTC in Settings.
    timezoneId: 'America/New_York',
    ignoreHTTPSErrors: true,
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
  };
  const browsing = {
    context: null,
    failures: null,
    async openContext() {
      const opening = browser.newContext(settings);
      this.context = await within('the browser opens a context', opening);
      this.failures = watchFailures(this.context);
    },
  };
  const violations = [];
  const watch = (page) =>
    page.on('console', (message) => {
      const text = message.text();
      // Zod tries whether it may compile its schemas and does without; only Firefox says so.
      if (/content.security.policy/i.test(text) && !/JavaScript eval/.test(text))
        violations.push(text);
    });
  const open = async () => {
    const page = await within('the browser opens a page', browsing.context.newPage());
    watch(page);
    await page.goto('/settings/tags');
    return page;
  };
  const tags = (page) => page.getByRole('region', { name: 'Tags', exact: true });
  const tag = (page, name) => tags(page).getByText(name, { exact: true });
  const syncStatus = (page) => page.locator('[data-sync-indicator]').getByRole('status');
  const offline = (page) =>
    syncStatus(page)
      .filter({ hasText: /^Offline · 4 unsaved$/ })
      .waitFor();
  const saveTag = async (page, title, name) => {
    const form = page.getByRole('dialog', { name: title, exact: true });
    await form.getByLabel('Name', { exact: true }).fill(name);
    await form.getByRole('button', { name: 'Save tag', exact: true }).click();
    await form.waitFor({ state: 'detached' });
    await tag(page, name).waitFor();
  };
  const add = async (page, name) => {
    await tags(page).getByRole('button', { name: 'New tag', exact: true }).click();
    await saveTag(page, 'New tag', name);
  };
  let page;
  const title = () => within('the page tells its title', page.title());
  try {
    page = await openUntilOffline(browsing, watch);
    if (browserType === chromium) {
      for (const path of [
        '/api/compatibility?check=1',
        '/api/shapes/none?offset=-1',
        '/build.json?check=1',
      ])
        assert.ok(await goesPastWorker(page, path), `${path} goes past the worker`);
      assert.ok(!(await goesPastWorker(page, '/index.html')), 'the worker has the app');
    }
    await add(page, 'Kitchen');
    await until('a write reaches the server', async () => (await names()).includes('Kitchen'));
    await tag(page, 'Kitchen').waitFor();
    const files = await within(
      'the page lists its stored files',
      page.evaluate(async () => {
        const found = [];
        for await (const name of (await navigator.storage.getDirectory()).keys()) found.push(name);
        return found;
      }),
    );
    assert.ok(files.includes(`bounce-${user.id}.sqlite`), `a device database: ${files}`);
    // Streamed rows are shown before they are stored.
    await page.waitForTimeout(3000);

    // The server goes away: the app opens from its cache, with its rows, and takes changes.
    proxy.connection = 'down';
    await page.reload();
    await tag(page, 'Kitchen').waitFor();
    await checkHome(page);
    await add(page, 'Garden');
    await add(page, 'Attic');
    await tags(page).getByRole('button', { name: 'More for Attic' }).click();
    await page.getByRole('menuitem', { name: 'Delete' }).click();
    await page
      .getByRole('dialog', { name: 'Delete Attic?' })
      .getByRole('button', { name: 'Delete tag' })
      .click();
    await tags(page).getByRole('button', { name: 'Edit Kitchen' }).click();
    await saveTag(page, 'Edit tag', 'Pantry');
    await offline(page);
    // As a closed and reopened app, not only a reloaded page.
    await within('the page closes', page.close());
    page = await open();
    for (const name of ['Pantry', 'Garden']) await tag(page, name).waitFor();
    assert.equal(await within('the page counts its tags', tag(page, 'Attic').count()), 0);
    await offline(page);

    // It comes back, and loses the answer to the first write: that one is sent again.
    proxy.lose = 'POST';
    proxy.connection = 'up';
    await until('the queue reaches the server', async () => {
      const found = await names();
      return found.join() === 'Garden,Pantry';
    });
    assert.equal(proxy.lost, 1);
    await until('nothing is left to send', async () => (await syncStatus(page).count()) === 0);
    assert.deepEqual(await names(), ['Garden', 'Pantry']);

    // A new build: the page stays on the old one until asked, then keeps what is queued.
    proxy.connection = 'no api';
    proxy.newBuild = true;
    proxy.newBuildId = '00000000-0000-4000-8000-000000000002';
    await add(page, 'Cellar');
    await page.reload();
    await page.getByRole('dialog', { name: 'App update available' }).waitFor();
    assert.equal(await title(), 'Bounce');
    // A page that syncs sends requests at any moment. One must not start the old service worker
    // again while the new one takes over.
    await within(
      'the old page starts its requests',
      page.evaluate(() => {
        window.oldPage = true;
        setInterval(() => void fetch('/api/health?check=1').catch(() => {}), 2);
      }),
    );
    proxy.newBuildId = null;
    await Promise.all([
      page.waitForEvent('load'),
      page.getByRole('button', { name: 'Reload to update' }).click(),
    ]);
    await tag(page, 'Cellar').waitFor();
    assert.equal(await title(), 'New Bounce');
    const oldPage = page.evaluate(() => window.oldPage);
    assert.equal(await within('the page tells whether it is new', oldPage), undefined);
    proxy.connection = 'up';
    await until('a write made before the update', async () => (await names()).includes('Cellar'));

    // A server this build cannot speak to: nothing is sent, shown as such and lost.
    proxy.protocol = { min: API_PROTOCOL_VERSION + 1, max: API_PROTOCOL_VERSION + 1 };
    await page.reload();
    // The prompt says so first, and hides the page from assistive technology until put off.
    const keepWorkingOffline = async () => {
      const required = page.getByRole('dialog', { name: 'Update required to sync' });
      await required.getByRole('button', { name: 'Keep working offline' }).click();
      await required.waitFor({ state: 'detached' });
    };
    await keepWorkingOffline();
    await syncStatus(page).getByText('Update the app to sync').waitFor();
    await add(page, 'Shed');
    await page.waitForTimeout(1500);
    await page.reload();
    await keepWorkingOffline();
    await tag(page, 'Shed').waitFor();
    proxy.protocol = null;
    await page.reload();
    await until('a write made before the server was updated', async () =>
      (await names()).includes('Shed'),
    );
    assert.deepEqual(await names(), ['Cellar', 'Garden', 'Pantry', 'Shed']);
    await checkPush(browserType, browsing.context, page, proxy.base, user);
    assert.deepEqual(violations, []);
    console.log(
      `PASS: offline start, writes, updates and push${browserType === chromium ? '' : ' settings'} in ${browserType.name()} ${browser.version()}.`,
    );
  } catch (error) {
    interruption.signal.throwIfAborted();
    console.error(await explain(error, browsing));
    console.error('Content security policy violations:', violations);
    throw error;
  } finally {
    await closeBrowser(browser);
    proxy.stop();
  }
}

export async function checkOffline(server) {
  await check(chromium, server);
  if (process.env.E2E_FIREFOX === '1') await check(firefox, server);
}
