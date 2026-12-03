import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { test } from 'node:test';

const check = () =>
  spawnSync(process.execPath, ['scripts/generate-brand-assets.mjs', '--check'], {
    encoding: 'utf8',
  });

// Each case changes a file nothing else reads, and puts it back however the check ends.
async function withChange(path: string, run: () => void) {
  const original = await readFile(path);
  await writeFile(path, Buffer.concat([original, Buffer.from('\n')]));
  try {
    run();
  } finally {
    await writeFile(path, original);
  }
}

test('the committed platform assets are what the brand sources generate', () => {
  const result = check();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^Verified \d+ platform assets/);
});

test('refuses a brand source that differs from its reviewed hash', async () => {
  await withChange('bounce-brand/README.md', () => {
    const result = check();
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Brand source changed: README\.md/);
  });
});

test('refuses a hand-edited platform asset', async () => {
  await withChange('apps/web/public/wordmarks/bounce-wordmark-light.svg', () => {
    const result = check();
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Generated asset differs: .*bounce-wordmark-light\.svg/);
  });
});

test('accepts no arguments but --check', () => {
  const result = spawnSync(process.execPath, ['scripts/generate-brand-assets.mjs', '--force'], {
    encoding: 'utf8',
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Usage: node scripts\/generate-brand-assets\.mjs \[--check\]/);
});
