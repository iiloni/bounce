import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFile, cp, mkdtemp, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, before, test } from 'node:test';

const repository = resolve(import.meta.dirname, '..');
let copy = '';

// The refusals change files, so they run on a copy: an interrupted run must not leave the
// checkout's sources or assets altered.
before(async () => {
  copy = await mkdtemp(join(tmpdir(), 'bounce-brand-check-'));
  for (const path of [
    'scripts/generate-brand-assets.mjs',
    'bounce-brand',
    'apps/web/public',
    'apps/web/android/app/src/main/res',
    'favicon.ico',
  ])
    await cp(join(repository, path), join(copy, path), { recursive: true });
  await symlink(join(repository, 'node_modules'), join(copy, 'node_modules'), 'dir');
});
after(() => rm(copy, { recursive: true, force: true }));

const run = (cwd: string, ...args: string[]) =>
  spawnSync(process.execPath, ['scripts/generate-brand-assets.mjs', ...args], {
    cwd,
    encoding: 'utf8',
  });

test('the committed platform assets are what the brand sources generate', () => {
  const result = run(repository, '--check');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^Verified \d+ platform assets/);
});

test('refuses a brand source that differs from its reviewed hash', async () => {
  await appendFile(join(copy, 'bounce-brand/README.md'), '\n');
  try {
    const result = run(copy, '--check');
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Brand source changed: README\.md/);
  } finally {
    await cp(join(repository, 'bounce-brand/README.md'), join(copy, 'bounce-brand/README.md'));
  }
});

test('refuses a hand-edited platform asset', async () => {
  const asset = 'apps/web/public/wordmarks/bounce-wordmark-light.svg';
  await appendFile(join(copy, asset), '\n');
  try {
    const result = run(copy, '--check');
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Generated asset differs: .*bounce-wordmark-light\.svg/);
  } finally {
    await cp(join(repository, asset), join(copy, asset));
  }
});

test('accepts no arguments but --check', () => {
  const result = run(repository, '--force');
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Usage: node scripts\/generate-brand-assets\.mjs \[--check\]/);
});
