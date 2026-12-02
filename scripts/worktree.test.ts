import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

const root = join(import.meta.dirname, '..');

// The patterns exactly as worktree.sh builds them, appended lines included.
const fromScript = (name: string) =>
  execFileSync(
    'bash',
    ['-c', `eval "$(grep -E "^${name}\\+?=" scripts/worktree.sh)"; printf %s "$${name}"`],
    { cwd: root, encoding: 'utf8' },
  );
const disposable = fromScript('DISPOSABLE');
const kept = new RegExp(fromScript('PROTECTED'));

// The ignored paths remove_worktree would refuse, read the way it reads them. Every file given
// must be ignored: one that is not would be refused as an untracked file instead.
function unexpectedIgnored(files: string[]): string[] {
  const repo = mkdtempSync(join(tmpdir(), 'bounce-worktree-'));
  try {
    execFileSync('git', ['init', '-q'], { cwd: repo });
    for (const ignore of [
      '.gitignore',
      'apps/web/android/.gitignore',
      'apps/web/android/app/.gitignore',
    ]) {
      mkdirSync(dirname(join(repo, ignore)), { recursive: true });
      copyFileSync(join(root, ignore), join(repo, ignore));
    }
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
    return ignored.filter((path) => !pattern.test(path) || kept.test(path));
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
}

test('dependencies, build and Gradle output do not block removing a worktree', () => {
  assert.deepEqual(
    unexpectedIgnored([
      'node_modules/zod/index.js',
      'apps/web/node_modules/react/index.js',
      'apps/web/dist/index.html',
      'apps/server/tsconfig.tsbuildinfo',
      'apps/web/android/.gradle/8.14/checksums/checksums.lock',
      'apps/web/android/build/reports/problems/problems-report.html',
      'apps/web/android/app/build/outputs/apk/dev/debug/app-dev-debug.apk',
      'apps/web/android/app/src/main/assets/public/index.html',
      'apps/web/android/app/src/main/assets/capacitor.config.json',
      'apps/web/android/app/src/main/assets/capacitor.plugins.json',
      'apps/web/android/app/src/main/res/xml/config.xml',
      'apps/web/android/capacitor-cordova-android-plugins/build.gradle',
      'playwright-report/index.html',
      'test-results/.last-run.json',
      '.env.worktree',
    ]),
    [],
  );
});

test('signing keys and local settings still block removing a worktree', () => {
  const protectedFiles = [
    '.env',
    '.env.production',
    'release.keystore',
    'apps/web/upload.jks',
    'apps/web/android/local.properties',
    'apps/web/android/release.keystore',
    'apps/web/android/app/upload.jks',
    'apps/web/android/app/build/release.keystore',
    'apps/web/android/.idea/workspace.xml',
  ];
  assert.deepEqual(unexpectedIgnored(protectedFiles).sort(), protectedFiles.sort());
});
