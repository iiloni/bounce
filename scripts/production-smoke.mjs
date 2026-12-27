#!/usr/bin/env node
// Explicitly disposable: never reads an operator's .env or reuses a Compose project.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { API_PROTOCOL_VERSION } from '../packages/shared/src/protocol.ts';
import { checkOffline } from './production-offline.mjs';
import { interruption, requestLimit } from './production-waits.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const project = `bounce_smoke_${randomBytes(6).toString('hex')}`;
const image = `bounce:smoke-${project}`;
const work = mkdtempSync(join(tmpdir(), 'bounce-production-'));
const secret = () => randomBytes(32).toString('hex');
const envFile = join(work, '.env');
const override = join(work, 'override.yaml');
writeFileSync(
  envFile,
  `${Object.entries({
    BOUNCE_IMAGE: image,
    BETTER_AUTH_URL: 'https://bounce.example.com',
    BETTER_AUTH_SECRET: secret(),
    POSTGRES_PASSWORD: secret(),
    ELECTRIC_SECRET: secret(),
  })
    .map(([key, value]) => `${key}=${value}`)
    .join('\n')}\n`,
  { mode: 0o600 },
);
writeFileSync(override, `services:\n  app:\n    ports: !override\n      - '127.0.0.1::3000'\n`);
const compose = [
  'compose',
  '--project-name',
  project,
  '--env-file',
  envFile,
  '--project-directory',
  root,
  '-f',
  join(root, 'docker-compose.yml'),
  '-f',
  override,
];
/** For a command whose output is read, such as a backup's. Building the image can take longer. */
const CAPTURE_LIMIT = 300_000;
function run(args, { capture = false, allowFailure = false } = {}) {
  const result = spawnSync('docker', args, {
    cwd: root,
    encoding: 'utf8',
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    timeout: capture ? CAPTURE_LIMIT : undefined,
  });
  if (result.error?.code === 'ETIMEDOUT') {
    const command = args.slice(args[0] === 'compose' ? compose.length : 0).join(' ');
    throw new Error(`Timed out after ${CAPTURE_LIMIT / 1000} s: docker ${command}`);
  }
  if (!allowFailure && result.status !== 0) {
    if (capture) process.stderr.write(result.stderr ?? '');
    throw new Error(`Docker ${args[0]} failed (${result.status})`);
  }
  return result.stdout?.trim() ?? '';
}
const dc = (args, options) => run([...compose, ...args], options);
// Ctrl-C also reaches the running Docker command, whose failure leads to the teardown below.
// Without handlers it would end this process first and leave the project behind. Between
// Docker commands, as in the steps with a browser, the waits end instead.
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    interruption.abort(new Error(`Interrupted by ${signal}`));
  });
}
try {
  run([
    'build',
    '--target',
    'production',
    '--build-arg',
    'BOUNCE_CHANNEL=preview',
    '--build-arg',
    'BOUNCE_VERSION=0.0.1-preview',
    '-t',
    image,
    '.',
  ]);
  dc(['up', '-d', '--wait', '--wait-timeout', '180']);
  const published = () => `http://${dc(['port', 'app', '3000'], { capture: true })}`;
  let base = published();

  const sql = (query) =>
    dc(
      [...['exec', '-T', 'postgres', 'psql', '-U', 'bounce', '-d', 'bounce', '-At', '-c'], query],
      { capture: true },
    );
  const get = (path, headers) => fetch(base + path, { headers, signal: requestLimit() });
  const health = await get('/api/health');
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { ok: true });
  assert.equal(
    health.headers.get('content-security-policy'),
    "default-src 'none'; frame-ancestors 'none'",
  );
  assert.equal((await get('/assets/missing.js')).status, 404);
  // Only the development stack's does without (docker-compose.dev.yml).
  assert.equal(sql('SHOW fsync'), 'on');
  // Set before any device opens a shape, which could otherwise fail a write to the table.
  assert.equal(
    sql(
      "SELECT count(*) FROM pg_class WHERE oid IN ('trackers'::regclass, 'home_members'::regclass) AND relreplident = 'f'",
    ),
    '2',
  );

  const api = (path, { token, headers, body, method = body ? 'POST' : 'GET' } = {}) =>
    fetch(`${base}/api/${path}`, {
      method,
      headers: {
        'X-Bounce-Protocol': String(API_PROTOCOL_VERSION),
        'Content-Type': 'application/json',
        Origin: 'https://bounce.example.com',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      body: body && JSON.stringify(body),
      signal: requestLimit(),
    });
  const signUp = (name, headers) =>
    api('auth/sign-up/email', {
      headers,
      body: { name, email: `${name}@example.com`, password: secret() },
    });
  const homesOf = async (token) => {
    const response = await api(homes, { token });
    assert.equal(response.status, 200, await response.clone().text());
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const rows = new Map();
    for (const { key, value } of await response.json()) if (key) rows.set(key, value);
    return [...rows.values()];
  };
  for (const missing of ['', 'nothing']) {
    assert.equal((await api(missing)).status, 404, `/api/${missing}`);
  }
  const homes = 'shapes/homes?offset=-1';
  assert.equal((await api(homes)).status, 401);
  assert.equal(
    (await api(homes, { headers: { 'X-Bounce-Protocol': String(API_PROTOCOL_VERSION - 1) } }))
      .status,
    426,
  );
  assert.equal((await get(`/api/${homes}`)).status, 426);

  // The first account is the admin. After it, registration is closed to anyone uninvited.
  const first = await signUp('first', { 'X-Bounce-Time-Zone': 'Europe/Berlin' });
  assert.equal(first.status, 200, await first.clone().text());
  assert.equal((await first.json()).user.role, 'admin');
  const admin = first.headers.get('set-auth-token');
  // Version discovery answers without the protocol header, so an outgrown app finds its update.
  const updates = await get('/api/updates', { Authorization: `Bearer ${admin}` });
  assert.equal(updates.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await updates.json(), { version: '0.0.1-preview', channel: 'preview' });
  // Electric takes the secret it was given, through the proxy that knows whose rows to ask for.
  assert.deepEqual(
    (await homesOf(admin)).map((home) => home.time_zone),
    ['Europe/Berlin'],
  );
  const refused = await signUp('refused');
  assert.equal(refused.status, 403);
  assert.equal(
    (await refused.json()).message,
    'This server is not accepting new accounts. Ask its admin for an invite.',
  );
  const join = async (name) => {
    const { token } = await (await api('admin/invites', { token: admin, body: {} })).json();
    let joined = await signUp(name, { 'X-Bounce-Invite': token });
    // Sign-ups are limited in production, and this makes several in a row.
    const deadline = Date.now() + 120_000;
    while (joined.status === 429 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      joined = await signUp(name, { 'X-Bounce-Invite': token });
    }
    assert.equal(joined.status, 200, await joined.clone().text());
    return joined;
  };
  const invited = await join('invited');
  const member = invited.headers.get('set-auth-token');
  assert.deepEqual(
    (await homesOf(member)).map((home) => home.time_zone),
    ['UTC'],
  );
  const renamed = await api('home', {
    method: 'PATCH',
    token: member,
    body: { timeZone: 'Asia/Tokyo' },
  });
  assert.equal(typeof (await renamed.json()).txid, 'number');
  assert.equal((await api('admin/users', { token: member })).status, 403);

  const page = await get('/');
  const html = await page.text();
  assert.match(html, /<title>Bounce<\/title>/);
  assert.equal(page.headers.get('cache-control'), 'no-cache');
  assert.match(page.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/);
  assert.equal(page.headers.get('strict-transport-security'), 'max-age=31536000');
  // A client-side route is the same page, and its script is served as one.
  assert.equal(await (await get('/some/page')).text(), html);
  const script = html.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
  assert.ok(script);
  const asset = await get(script);
  assert.equal(asset.status, 200);
  assert.match(asset.headers.get('content-type') ?? '', /javascript/);

  // A browser asks for these on every check for an update, so nothing may keep old ones.
  for (const [path, type] of [
    ['/sw.js', /javascript/],
    ['/build.json', /json/],
  ]) {
    const file = await get(path);
    assert.equal(file.status, 200, path);
    assert.equal(file.headers.get('cache-control'), 'no-store', path);
    assert.match(file.headers.get('content-type') ?? '', type, path);
  }
  const manifest = await (await get('/manifest.webmanifest')).json();
  assert.equal(manifest.name, 'Bounce Preview');
  for (const { src } of manifest.icons) {
    const icon = await get(src);
    assert.equal(icon.headers.get('content-type'), 'image/png', src);
  }

  await checkOffline({ upstream: base, origin: 'https://bounce.example.com', join });

  const migrations = dc(
    [
      ...['exec', '-T', 'postgres', 'psql', '-U', 'bounce', '-d', 'bounce', '-At', '-c'],
      'SELECT to_regclass($$drizzle.__drizzle_migrations$$)',
    ],
    { capture: true },
  );
  assert.equal(migrations, 'drizzle.__drizzle_migrations');

  // Server backups with the CLI the image ships, as scripts/backup.sh runs it (docs/backups.md).
  const cli = (args, run = 'exec') =>
    dc(
      [
        run,
        ...(run === 'run' ? ['--rm'] : []),
        '-T',
        'app',
        'node',
        'dist/backups/cli.mjs',
        ...args,
      ],
      {
        capture: true,
      },
    );
  assert.equal((await api('push/key', { token: admin })).status, 200);
  const pushKey = sql('SELECT public_key FROM push_keys');
  assert.ok(pushKey);
  const made = cli(['create']);
  const backup = made.split(/\s+/)[0];
  assert.match(backup, /^bounce-backup-[\d_-]+-manual\.zip$/);
  assert.match(made, /\d+ users/);
  assert.match(cli(['inspect', backup]), /Every file matches its checksum/);
  assert.ok(Number(sql('SELECT count(*) FROM session')) > 0);
  sql("UPDATE homes SET time_zone = 'Pacific/Auckland'; DELETE FROM push_keys;");
  // Nothing may write while the tables are replaced, so the app is stopped first. It stops by itself
  // while an app waits for changes and a browser holds a connection. Docker kills a server that does
  // not stop after 10 s, with exit code 137.
  const readShape = (query) => api(`shapes/tags?${query}`, { token: admin });
  let resume = 'offset=-1';
  for (;;) {
    const shape = await readShape(resume);
    assert.equal(shape.status, 200, await shape.clone().text());
    await shape.text();
    const at = (name) => shape.headers.get(`electric-${name}`) ?? '';
    resume = `offset=${at('offset')}&handle=${at('handle')}`;
    if (shape.headers.has('electric-up-to-date')) break;
  }
  let polling = true;
  const poll = readShape(`${resume}&live=true`)
    .catch(() => null)
    .finally(() => {
      polling = false;
    });
  const silent = connect(Number(new URL(base).port), '127.0.0.1').on('error', () => {});
  await new Promise((resolve) => setTimeout(resolve, 1000));
  assert.ok(polling, 'The app waits for changes');
  const exitCode = () => dc(['ps', '-a', '--format', '{{.ExitCode}}', 'app'], { capture: true });
  const stopping = Date.now();
  dc(['stop', 'app']);
  const took = Date.now() - stopping;
  assert.equal(exitCode(), '0');
  assert.ok(took < 5000, `Stopping took ${took} ms`);
  await poll;
  silent.destroy();
  assert.match(cli(['restore', backup, '--yes'], 'run'), /Restored the backup made at/);
  dc(['up', '-d', '--no-deps', '--wait', '--wait-timeout', '180', 'app']);
  // A new container publishes its port anew.
  base = published();
  const zones = sql('SELECT time_zone FROM homes').split('\n');
  assert.ok(zones.includes('Asia/Tokyo') && zones.includes('Europe/Berlin'), zones.join());
  assert.ok(!zones.includes('Pacific/Auckland'), zones.join());
  assert.equal(sql('SELECT public_key FROM push_keys'), pushKey);
  // Sessions are never in a backup, and a restore leaves none behind.
  assert.equal(sql('SELECT count(*) FROM session'), '0');
  assert.equal((await api('push/key', { token: admin })).status, 401);
  assert.equal(sql("SELECT count(*) FROM pg_database WHERE datname LIKE 'bounce_restore_%'"), '0');
  assert.match(cli(['list']), /-pre-restore\.zip/);

  // Docker's stop signal reaches the server, which exits by itself instead of being killed.
  dc(['stop', 'app']);
  assert.equal(exitCode(), '0');
  // Signals are delivered between Docker commands, which block this process.
  await new Promise((settled) => setImmediate(settled));
  interruption.signal.throwIfAborted();
  console.log(
    'PASS: production build, boot, migrations, health, accounts, invites, the protocol gate, sync, web app, offline use, updates, security headers, backup and restore, and a clean stop with an app connected.',
  );
} catch (error) {
  if (!interruption.signal.aborted) dc(['logs', '--tail', '80'], { allowFailure: true });
  throw error;
} finally {
  dc(['down', '--volumes', '--remove-orphans'], { allowFailure: true });
  run(['image', 'rm', image], { allowFailure: true });
  rmSync(work, { recursive: true, force: true });
}
// A browser that did not close would keep this process waiting.
process.exit();
