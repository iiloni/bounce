import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';

test('Playwright scales only local runs and accepts positive worker overrides', async () => {
  process.env.E2E_BASE_URL = 'http://localhost';
  const { workerCount } = await import('../playwright.config.ts');
  const threshold = 24 * 1024 ** 3;
  assert.equal(workerCount({}, 12, threshold), 4);
  assert.equal(workerCount({}, 11, threshold), 2);
  assert.equal(workerCount({}, 12, threshold - 1), 2);
  assert.equal(workerCount({ E2E_WORKERS: '3' }, 1, 0), 3);
  assert.equal(workerCount({ CI: 'true', E2E_WORKERS: '9' }, 16, threshold), 2);
  for (const value of ['', '0', '-1', '1.5', 'abc']) {
    assert.throws(() => workerCount({ E2E_WORKERS: value }, 12, threshold), /positive integer/);
  }
});

type TestContext = Parameters<NonNullable<Parameters<typeof test>[0]>>[0];
type Run = ReturnType<ReturnType<typeof sandbox>['run']>;

// Each test gets its own turn directory, so it never waits on a real run or on another test.
function sandbox(t: TestContext) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'bounce-test-slots-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const turnDir = join(dir, 'turns');
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  // Stand in for compose exec. Stdin lets the test release a particular holder.
  writeFileSync(join(bin, 'docker'), '#!/bin/sh\necho admitted\nread -r finish\n', {
    mode: 0o755,
  });
  const admissions: string[] = [];
  const baseEnv: NodeJS.ProcessEnv = { ...process.env };
  for (const name of ['BOUNCE_TEST_SLOTS', 'DEV_TEST_SLOTS', 'DEV_TURN_DIR']) delete baseEnv[name];

  function repo(name: string) {
    const root = join(dir, name);
    mkdirSync(root);
    const git = (...args: string[]) => execFileSync('git', ['-C', root, ...args]);
    git('init', '-q');
    git(
      '-c',
      'user.name=test',
      '-c',
      'user.email=test@example.com',
      'commit',
      '-qm',
      'fixture',
      '--allow-empty',
    );
    let trees = 0;
    return {
      worktree() {
        const tree = join(root, `tree-${trees++}`);
        git('worktree', 'add', '-q', '--detach', tree);
        mkdirSync(join(tree, 'scripts'));
        for (const file of ['dev.sh', 'worktree-processes.sh']) {
          copyFileSync(join(import.meta.dirname, file), join(tree, 'scripts', file));
        }
        writeFileSync(join(tree, '.env.worktree'), '');
        return tree;
      },
    };
  }

  // Stands in for the CPU and memory detection.
  function detect(output: string) {
    writeFileSync(join(bin, 'node'), `#!/bin/sh\necho '${output}'\n`, { mode: 0o755 });
  }

  function run(tree: string, env: Record<string, string> = {}) {
    const child = spawn('bash', ['scripts/dev.sh', 'check'], {
      cwd: tree,
      detached: true,
      env: {
        ...baseEnv,
        BOUNCE_WORKTREE_ENV: join(tree, '.env.worktree'),
        DEV_TURN_DIR: turnDir,
        PATH: `${bin}:${process.env.PATH}`,
        ...env,
      },
    });
    const closed = once(child, 'close');
    t.after(() => {
      if (child.exitCode === null && child.signalCode === null) child.stdin.end('\n');
    });
    let output = '';
    child.stdout.on('data', (chunk) => {
      output += chunk;
      if (String(chunk).includes('admitted')) admissions.push(tree);
    });
    child.stderr.on('data', (chunk) => {
      output += chunk;
    });
    return {
      tree,
      waitFor: async (message: string) => {
        const deadline = Date.now() + 10000;
        while (!output.includes(message)) {
          assert.ok(
            child.exitCode === null && Date.now() < deadline,
            `expected ${message}, got ${output}`,
          );
          await delay(20);
        }
      },
      output: () => output,
      exit: async () => {
        await closed;
        return { code: child.exitCode, output };
      },
      interrupt: async () => {
        // A terminal sends Ctrl+C to the entire foreground process group.
        assert.ok(child.pid);
        process.kill(-child.pid, 'SIGINT');
        const [code, signal] = await closed;
        assert.ok(code === 130 || signal === 'SIGINT');
      },
      release: async () => {
        child.stdin.end('\n');
        assert.deepEqual(await closed, [0, null]);
      },
    };
  }

  return { dir, turnDir, admissions, repo, detect, run };
}

function skipWithoutFlock(t: TestContext) {
  if (!spawnSync('flock', ['--version']).error) return false;
  t.skip('requires flock');
  return true;
}

async function admitAll(runs: Run[]) {
  for (const run of runs) await run.waitFor('admitted');
}

for (const slots of [1, 2]) {
  test(`dev.sh admits ${slots} concurrent worktrees and reuses a released slot`, async (t) => {
    if (skipWithoutFlock(t)) return;
    const box = sandbox(t);
    const repo = box.repo('repo');
    const env = { BOUNCE_TEST_SLOTS: String(slots) };
    const holders: Run[] = [];
    for (let i = 0; i < slots; i++) {
      const holder = box.run(repo.worktree(), env);
      await holder.waitFor('admitted');
      holders.push(holder);
    }
    const waiting = box.run(repo.worktree(), env);
    await waiting.waitFor(`Slot ${slots}: check in`);
    assert.doesNotMatch(waiting.output(), /admitted/);
    for (const holder of holders) assert.ok(waiting.output().includes(holder.tree));
    const holder = holders.pop();
    assert.ok(holder);
    if (slots === 2) await holder.interrupt();
    else await holder.release();
    await waiting.waitFor('admitted');
    await waiting.release();
    for (const holder of holders) await holder.release();
  });
}

test('dev.sh shares slots with other repos that use the same turn directory', async (t) => {
  if (skipWithoutFlock(t)) return;
  const box = sandbox(t);
  const env = { BOUNCE_TEST_SLOTS: '1' };
  const holder = box.run(box.repo('first').worktree(), env);
  await holder.waitFor('admitted');
  const waiting = box.run(box.repo('second').worktree(), env);
  await waiting.waitFor(`Slot 1: check in ${holder.tree}`);
  assert.doesNotMatch(waiting.output(), /admitted/);
  await holder.release();
  await waiting.waitFor('admitted');
  await waiting.release();
});

test('dev.sh admits queued runs in the order they arrived', async (t) => {
  if (skipWithoutFlock(t)) return;
  const box = sandbox(t);
  const repos = [box.repo('first'), box.repo('second')];
  const env = { BOUNCE_TEST_SLOTS: '1' };
  const holder = box.run(repos[0].worktree(), env);
  await holder.waitFor('admitted');
  const queued: Run[] = [];
  for (let i = 0; i < 4; i++) {
    const run = box.run(repos[i % 2].worktree(), env);
    await run.waitFor('Waiting');
    queued.push(run);
  }
  let current = holder;
  for (const next of queued) {
    await current.release();
    await next.waitFor('admitted');
    // The slot poll runs every second; give a run that jumped the line time to show.
    await delay(1500);
    current = next;
  }
  await current.release();
  assert.deepEqual(
    box.admissions,
    [holder, ...queued].map((run) => run.tree),
  );
  for (const run of queued.slice(1)) assert.match(run.output(), /^Waiting in line/m);
});

test('dev.sh takes BOUNCE_TEST_SLOTS, then DEV_TEST_SLOTS, then the detected count', async (t) => {
  if (skipWithoutFlock(t)) return;
  const box = sandbox(t);
  const repo = box.repo('repo');
  const pairs: { detected: string; env: Record<string, string>; slots: number }[] = [
    // DEV_TEST_SLOTS overrides detection, and BOUNCE_TEST_SLOTS overrides both.
    { detected: '1', env: { DEV_TEST_SLOTS: '2' }, slots: 2 },
    { detected: '2', env: { DEV_TEST_SLOTS: '1' }, slots: 1 },
    { detected: '1', env: { BOUNCE_TEST_SLOTS: '2', DEV_TEST_SLOTS: '1' }, slots: 2 },
    { detected: '2', env: { BOUNCE_TEST_SLOTS: '1', DEV_TEST_SLOTS: '2' }, slots: 1 },
    { detected: '2', env: {}, slots: 2 },
    { detected: '1', env: {}, slots: 1 },
  ];
  for (const { detected, env, slots } of pairs) {
    box.detect(detected);
    const holders = Array.from({ length: slots }, () => box.run(repo.worktree(), env));
    await admitAll(holders);
    const waiting = box.run(repo.worktree(), env);
    await waiting.waitFor(`Slot ${slots}: check in`);
    assert.equal(waiting.output().match(/^ {2}Slot \d+:/gm)?.length, slots);
    for (const holder of holders) await holder.release();
    await waiting.waitFor('admitted');
    await waiting.release();
  }
});

test('dev.sh refuses a slot count that is not a positive integer', async (t) => {
  if (skipWithoutFlock(t)) return;
  const box = sandbox(t);
  const tree = box.repo('repo').worktree();
  const cases: { detected: string; env: Record<string, string>; name: string }[] = [
    {
      detected: '1',
      env: { BOUNCE_TEST_SLOTS: '0', DEV_TEST_SLOTS: '1' },
      name: 'BOUNCE_TEST_SLOTS',
    },
    { detected: '1', env: { BOUNCE_TEST_SLOTS: '' }, name: 'BOUNCE_TEST_SLOTS' },
    { detected: '1', env: { DEV_TEST_SLOTS: '1.5' }, name: 'DEV_TEST_SLOTS' },
    { detected: '1', env: { DEV_TEST_SLOTS: 'abc' }, name: 'DEV_TEST_SLOTS' },
    { detected: '-1', env: {}, name: 'The detected test slot count' },
  ];
  for (const { detected, env, name } of cases) {
    box.detect(detected);
    const { code, output } = await box.run(tree, env).exit();
    assert.equal(code, 2, output);
    assert.ok(output.includes(`${name} must be a positive integer`), output);
    assert.doesNotMatch(output, /admitted/);
  }
});
