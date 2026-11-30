#!/usr/bin/env node
// Explicitly disposable: never reads an operator's .env or reuses a Compose project.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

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
function run(args, { capture = false, allowFailure = false } = {}) {
  const result = spawnSync('docker', args, {
    cwd: root,
    encoding: 'utf8',
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
  });
  if (!allowFailure && result.status !== 0) {
    if (capture) process.stderr.write(result.stderr ?? '');
    throw new Error(`Docker ${args[0]} failed (${result.status})`);
  }
  return result.stdout?.trim() ?? '';
}
const dc = (args, options) => run([...compose, ...args], options);
// Ctrl-C also reaches the running Docker command, whose failure leads to the teardown below.
// Without handlers it would end this process first and leave the project behind.
let interrupted = false;
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    interrupted = true;
  });
}
try {
  run([
    'build',
    '--target',
    'production',
    '--build-arg',
    'BOUNCE_CHANNEL=preview',
    '-t',
    image,
    '.',
  ]);
  dc(['up', '-d', '--wait', '--wait-timeout', '180']);
  const base = `http://${dc(['port', 'app', '3000'], { capture: true })}`;

  const health = await fetch(`${base}/api/health`);
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { ok: true });
  assert.equal(
    health.headers.get('content-security-policy'),
    "default-src 'none'; frame-ancestors 'none'",
  );
  for (const missing of ['/api', '/api/nothing', '/assets/missing.js']) {
    assert.equal((await fetch(base + missing)).status, 404, missing);
  }

  const page = await fetch(base);
  const html = await page.text();
  assert.match(html, /<title>Bounce<\/title>/);
  assert.equal(page.headers.get('cache-control'), 'no-cache');
  assert.match(page.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/);
  assert.equal(page.headers.get('strict-transport-security'), 'max-age=31536000');
  // A client-side route is the same page, and its script is served as one.
  assert.equal(await (await fetch(`${base}/some/page`)).text(), html);
  const script = html.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
  assert.ok(script);
  const asset = await fetch(base + script);
  assert.equal(asset.status, 200);
  assert.match(asset.headers.get('content-type') ?? '', /javascript/);

  const migrations = dc(
    [
      ...['exec', '-T', 'postgres', 'psql', '-U', 'bounce', '-d', 'bounce', '-At', '-c'],
      'SELECT to_regclass($$drizzle.__drizzle_migrations$$)',
    ],
    { capture: true },
  );
  assert.equal(migrations, 'drizzle.__drizzle_migrations');
  // Docker's stop signal reaches the server, which exits by itself instead of being killed.
  dc(['stop', 'app']);
  const stopped = dc(['ps', '-a', '--format', '{{.ExitCode}}', 'app'], { capture: true });
  assert.equal(stopped, '0');
  // Signals are delivered between Docker commands, which block this process.
  await new Promise((settled) => setImmediate(settled));
  assert.ok(!interrupted, 'interrupted');
  console.log(
    'PASS: production build, boot, migrations, health, web app, security headers and shutdown.',
  );
} catch (error) {
  dc(['logs', '--tail', '80'], { allowFailure: true });
  throw error;
} finally {
  dc(['down', '--volumes', '--remove-orphans'], { allowFailure: true });
  run(['image', 'rm', image], { allowFailure: true });
  rmSync(work, { recursive: true, force: true });
}
