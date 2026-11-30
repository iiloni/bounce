import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

const root = join(import.meta.dirname, '..');

// The pattern exactly as worktree.sh builds it, appended lines included.
const disposable = execFileSync(
  'bash',
  ['-c', 'eval "$(grep -E "^DISPOSABLE\\+?=" scripts/worktree.sh)"; printf %s "$DISPOSABLE"'],
  { cwd: root, encoding: 'utf8' },
);

// The ignored paths remove_worktree would refuse, read the way it reads them. Every file given
// must be ignored: one that is not would be refused as an untracked file instead.
function unexpectedIgnored(files: string[]): string[] {
  const repo = mkdtempSync(join(tmpdir(), 'bounce-worktree-'));
  try {
    execFileSync('git', ['init', '-q'], { cwd: repo });
    copyFileSync(join(root, '.gitignore'), join(repo, '.gitignore'));
    for (const file of files) {
      mkdirSync(dirname(join(repo, file)), { recursive: true });
      writeFileSync(join(repo, file), '');
    }
    const status = execFileSync(
      'git',
      [
        '-c',
        'core.quotePath=false',
        'status',
        '--porcelain',
        '--ignored',
        '--untracked-files=all',
        '-z',
      ],
      { cwd: repo, encoding: 'utf8' },
    );
    const ignored = status
      .split('\0')
      .filter((line) => line.startsWith('!! '))
      .map((line) => line.slice(3));
    assert.deepEqual(ignored.toSorted(), files.toSorted());
    const pattern = new RegExp(`^\\.env\\.worktree$|${disposable}`);
    return ignored.filter((path) => !pattern.test(path));
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
}

test('dependencies and build output do not block removing a worktree', () => {
  assert.deepEqual(
    unexpectedIgnored([
      'node_modules/zod/index.js',
      'apps/web/node_modules/react/index.js',
      'apps/web/dist/index.html',
      'apps/server/tsconfig.tsbuildinfo',
      'playwright-report/index.html',
      'test-results/.last-run.json',
      '.env.worktree',
    ]),
    [],
  );
});

test('signing keys and local settings still block removing a worktree', () => {
  const protectedFiles = ['.env', '.env.production', 'release.keystore', 'apps/web/upload.jks'];
  assert.deepEqual(unexpectedIgnored(protectedFiles).sort(), protectedFiles.sort());
});
