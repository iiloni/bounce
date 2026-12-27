import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { globSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, normalize } from 'node:path';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { changeScope, hasSchedule, needsAndroid } from './change-scope.ts';

const passing = {
  EVENT_NAME: 'pull_request',
  E2E_REQUESTED: 'true',
  SCOPE: 'full',
  MERGE_APPROVED: 'true',
  PR_APPROVED_NOW: 'true',
  REUSE_RESULT: 'success',
  RUN_CHECKS: 'true',
  CHECK_RESULT: 'success',
  NATIVE_RESULT: 'success',
  DESKTOP_RESULT: 'success',
  ANDROID_RESULT: 'success',
};

function validate(overrides: Record<string, string> = {}) {
  const result = spawnSync('bash', [new URL('./ci-validation.sh', import.meta.url).pathname], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH, ...passing, ...overrides },
  });
  assert.ifError(result.error);
  return result;
}

test('an unlabeled PR cannot pass validation, even with successful dependencies', () => {
  const result = validate({ E2E_REQUESTED: 'false', MERGE_APPROVED: 'false' });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /Apply "run e2e" for testing/);
});

test('E2E without merge approval cannot pass validation, even after all tests pass', () => {
  for (const MERGE_APPROVED of ['false', '']) {
    const result = validate({ MERGE_APPROVED });
    assert.equal(result.status, 1);
    assert.match(
      result.stdout,
      /Checks and both E2E projects passed, but merge approval is still required/,
    );
  }
  const failed = validate({ MERGE_APPROVED: 'false', DESKTOP_RESULT: 'failure' });
  assert.equal(failed.status, 1);
  assert.match(failed.stdout, /Desktop E2E must pass/);
});

test('a merge-approved PR passes only when every prerequisite succeeds', () => {
  assert.equal(validate().status, 0);
  for (const key of [
    'REUSE_RESULT',
    'CHECK_RESULT',
    'NATIVE_RESULT',
    'DESKTOP_RESULT',
    'ANDROID_RESULT',
  ]) {
    for (const value of ['failure', 'cancelled', 'skipped', '']) {
      assert.equal(validate({ [key]: value }).status, 1, `${key}=${value} must block merging`);
    }
  }
});

test('main, manual dispatch and merge queue run full validation without a PR label', () => {
  for (const EVENT_NAME of ['push', 'workflow_dispatch', 'merge_group']) {
    assert.equal(validate({ EVENT_NAME, MERGE_APPROVED: 'false' }).status, 0);
    assert.equal(validate({ EVENT_NAME, ANDROID_RESULT: 'skipped' }).status, 1);
  }
});

test('main/tag CI can reuse an independently verified full pass', () => {
  const skipped = {
    RUN_CHECKS: 'false',
    CHECK_RESULT: 'skipped',
    NATIVE_RESULT: 'skipped',
    DESKTOP_RESULT: 'skipped',
    ANDROID_RESULT: 'skipped',
  };
  for (const EVENT_NAME of ['push', 'workflow_dispatch']) {
    assert.equal(validate({ ...skipped, EVENT_NAME }).status, 0);
    assert.equal(validate({ ...skipped, EVENT_NAME, REUSE_RESULT: 'failure' }).status, 1);
  }
  for (const EVENT_NAME of ['pull_request', 'merge_group', '']) {
    assert.equal(validate({ ...skipped, EVENT_NAME }).status, 1);
  }
});

test('a PR label change can reuse full CI only with verified current approval', () => {
  const reused = {
    EVENT_ACTION: 'labeled',
    RUN_CHECKS: 'false',
    PR_CI_SOURCE: '12345',
    PR_APPROVED_NOW: 'true',
    CHECK_RESULT: 'skipped',
    NATIVE_RESULT: 'skipped',
    DESKTOP_RESULT: 'skipped',
    ANDROID_RESULT: 'skipped',
  };
  const result = validate(reused);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /Full CI already passed for this merge commit in run 12345/);
  assert.equal(validate({ ...reused, EVENT_ACTION: 'unlabeled' }).status, 1);
  assert.match(
    validate({ ...reused, MERGE_APPROVED: 'false' }).stdout,
    /but merge approval is still required/,
  );
  for (const [key, value] of [
    ['REUSE_RESULT', 'failure'],
    ['EVENT_ACTION', 'synchronize'],
    ['EVENT_NAME', 'merge_group'],
    ['SCOPE', 'docs'],
    ['E2E_REQUESTED', 'false'],
    ['PR_CI_SOURCE', ''],
    ['PR_CI_SOURCE', 'unknown'],
    ['MERGE_APPROVED', 'false'],
    ['PR_APPROVED_NOW', ''],
    ['PR_APPROVED_NOW', 'false'],
  ]) {
    assert.equal(validate({ ...reused, [key]: value }).status, 1, `${key}=${value}`);
  }
});

test('a documentation-only PR or main push passes on checks alone', () => {
  const docs = {
    SCOPE: 'docs',
    E2E_REQUESTED: 'false',
    NATIVE_RESULT: 'skipped',
    DESKTOP_RESULT: 'skipped',
    ANDROID_RESULT: 'skipped',
  };
  for (const EVENT_NAME of ['pull_request', 'push']) {
    const result = validate({ ...docs, EVENT_NAME });
    assert.equal(result.status, 0);
    assert.match(result.stdout, /E2E is not required for a documentation-only change/);
    for (const CHECK_RESULT of ['failure', 'cancelled', 'skipped', '']) {
      assert.equal(validate({ ...docs, EVENT_NAME, CHECK_RESULT }).status, 1);
    }
    assert.equal(validate({ ...docs, EVENT_NAME, REUSE_RESULT: 'failure' }).status, 1);
  }
  // Skipped E2E stays a failure wherever the change was not read, or was read as code.
  for (const EVENT_NAME of ['workflow_dispatch', 'merge_group', '']) {
    assert.equal(validate({ ...docs, EVENT_NAME }).status, 1);
  }
  for (const SCOPE of ['full', '']) {
    assert.equal(validate({ ...docs, SCOPE }).status, 1);
    assert.equal(validate({ ...docs, SCOPE, EVENT_NAME: 'push' }).status, 1);
  }
});

test('a documentation-only PR still needs merge approval, and tests when asked to', () => {
  const unapproved = validate({
    SCOPE: 'docs',
    E2E_REQUESTED: 'false',
    MERGE_APPROVED: 'false',
    NATIVE_RESULT: 'skipped',
    DESKTOP_RESULT: 'skipped',
    ANDROID_RESULT: 'skipped',
  });
  assert.equal(unapproved.status, 1);
  assert.match(
    unapproved.stdout,
    /documentation-only change, but merge approval is still required/,
  );
  // `run e2e` requested the suite, so its result counts again.
  assert.equal(validate({ FORCE_FULL: 'true' }).status, 0);
  assert.equal(validate({ FORCE_FULL: 'true', ANDROID_RESULT: 'failure' }).status, 1);
  assert.equal(validate({ FORCE_FULL: 'true', DESKTOP_RESULT: 'skipped' }).status, 1);
});

test('missing test-plan outputs cannot turn skipped jobs into successful validation', () => {
  assert.equal(validate({ RUN_CHECKS: '' }).status, 1);
  assert.equal(validate({ E2E_REQUESTED: '' }).status, 1);
});

test('a scoped result requires its promised jobs, approval and the right event', () => {
  const skipped = {
    NATIVE_RESULT: 'skipped',
    DESKTOP_RESULT: 'skipped',
    ANDROID_RESULT: 'skipped',
    SELECTED_RESULT: 'skipped',
  };
  const plans = {
    server: { NATIVE_RESULT: 'skipped' },
    web: {},
    specs: { ...skipped, SELECTED_RESULT: 'success' },
    native: { ...skipped, NATIVE_RESULT: 'success', E2E_REQUESTED: 'false' },
  };
  for (const [SCOPE, results] of Object.entries(plans)) {
    const plan = { SCOPE, ...results };
    assert.equal(validate(plan).status, 0, SCOPE);
    for (const [key, value] of [
      ['MERGE_APPROVED', 'false'],
      ['PR_APPROVED_NOW', 'false'],
      ['FORCE_FULL', 'true'],
      ['EVENT_NAME', 'push'],
      ['EVENT_NAME', 'workflow_dispatch'],
      ['CHECK_RESULT', 'skipped'],
    ]) {
      assert.equal(validate({ ...plan, [key]: value }).status, 1);
    }
    for (const value of ['skipped', 'failure', 'cancelled', '']) {
      for (const key of ['NATIVE_RESULT', 'DESKTOP_RESULT', 'ANDROID_RESULT', 'SELECTED_RESULT']) {
        if (
          ({ SELECTED_RESULT: 'skipped', ...passing, ...plan } as Record<string, string>)[key] ===
          'success'
        ) {
          assert.equal(validate({ ...plan, [key]: value }).status, 1, `${SCOPE} ${key}=${value}`);
        }
      }
    }
  }
  for (const SCOPE of ['', 'other']) assert.equal(validate({ SCOPE }).status, 1);
});

test('within CI only main can reuse a PR tree and a tag dispatch still runs full CI', () => {
  const plan = { RUN_CHECKS: 'false', PR_CI_SOURCE: '123', CHECK_RESULT: 'skipped' };
  assert.equal(validate({ ...plan, EVENT_NAME: 'push' }).status, 0);
  assert.equal(validate({ ...plan, EVENT_NAME: 'push', PR_CI_SOURCE: 'bad' }).status, 1);
  assert.equal(validate({ ...plan, EVENT_NAME: 'workflow_dispatch' }).status, 1);
});

const workflow = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');

const expression = (pattern: RegExp) => {
  const source = workflow.match(pattern)?.[1];
  assert.ok(source, String(pattern));
  return source.replaceAll('github.event.pull_request.labels.*.name', 'labels');
};
const gateName = expression(/name: \$\{\{ (.+\|\| 'validation') \}\}/);

test('before approval the checks that ran decide, and nothing else opts in', () => {
  const waiting = { BEFORE_APPROVAL: 'true', MERGE_APPROVED: 'false', PR_APPROVED_NOW: '' };
  const notRequested = {
    ...waiting,
    E2E_REQUESTED: 'false',
    SELECTED_RESULT: 'skipped',
    DESKTOP_RESULT: 'skipped',
    ANDROID_RESULT: 'skipped',
  };
  for (const SCOPE of ['full', 'web', 'server', 'specs', 'native', 'docs']) {
    const plan = { ...notRequested, SCOPE };
    const result = validate(plan);
    assert.equal(result.status, 0, SCOPE);
    assert.match(result.stdout, /Merging still needs the "merge on pass" label/);
    // The same results must still fail the check that allows merging.
    for (const BEFORE_APPROVAL of ['false', '']) {
      assert.equal(validate({ ...plan, BEFORE_APPROVAL }).status, 1, SCOPE);
    }
    for (const value of ['failure', 'cancelled', 'skipped', '']) {
      assert.equal(validate({ ...plan, REUSE_RESULT: value }).status, 1);
      assert.equal(validate({ ...plan, CHECK_RESULT: value }).status, 1);
      if (['full', 'web', 'native'].includes(SCOPE)) {
        assert.equal(validate({ ...plan, NATIVE_RESULT: value }).status, 1);
      }
    }
  }
  // `run e2e` asked for the suite, so it counts before approval too.
  assert.equal(validate(waiting).status, 0);
  for (const key of ['DESKTOP_RESULT', 'ANDROID_RESULT']) {
    for (const value of ['failure', 'cancelled', 'skipped', '']) {
      assert.equal(validate({ ...waiting, [key]: value }).status, 1);
    }
  }
  const rejected: Record<string, string>[] = [
    { MERGE_APPROVED: 'true' },
    { MERGE_APPROVED: '' },
    { EVENT_NAME: 'push' },
    { EVENT_NAME: 'merge_group' },
    { E2E_REQUESTED: '' },
    { FORCE_FULL: 'true' },
    { RUN_CHECKS: '' },
    { RUN_CHECKS: 'false', EVENT_ACTION: 'labeled', PR_CI_SOURCE: '123' },
  ];
  for (const overrides of rejected) {
    assert.equal(validate({ ...notRequested, ...overrides }).status, 1, JSON.stringify(overrides));
  }
});

test('on a PR only a confirmed wait renames the gate; every other path reports validation', () => {
  const guard = expression(/ {2}waiting:\n(?: {4}.*\n)*? {4}if: (.+)\n/);
  assert.match(
    workflow,
    /BEFORE_APPROVAL: \$\{\{ needs\.waiting\.outputs\.confirmed == github\.run_attempt \}\}/,
  );
  const contains = (values: string[], value: string) => values.includes(value);
  const name = (reuse: string, confirmed?: string) =>
    runInNewContext(gateName, {
      github: { event_name: 'pull_request', run_attempt: '2' },
      needs: { reuse: { result: reuse, outputs: {} }, waiting: { outputs: { confirmed } } },
    });
  for (const reuse of ['success', 'failure', 'cancelled']) {
    // A skipped, failed or cancelled `waiting` job has no output. A rerun of the gate alone
    // has the output of an earlier attempt.
    for (const confirmed of [undefined, '', '1']) {
      assert.equal(name(reuse, confirmed), 'validation');
    }
    assert.equal(name(reuse, '2'), 'checks before approval');
    for (const [event_name, action, label, labels, waits] of [
      ['pull_request', 'opened', undefined, [], true],
      ['pull_request', 'synchronize', undefined, ['run e2e'], true],
      ['pull_request', 'reopened', undefined, [], true],
      ['pull_request', 'labeled', 'run e2e', ['run e2e'], true],
      ['pull_request', 'unlabeled', 'run e2e', [], true],
      ['pull_request', 'unlabeled', 'merge on pass', [], false],
      ['pull_request', 'unlabeled', 'merge on pass', ['run e2e'], false],
      ['pull_request', 'labeled', 'merge on pass', ['merge on pass'], false],
      ['pull_request', 'synchronize', undefined, ['merge on pass'], false],
      ['pull_request', 'reopened', undefined, ['merge on pass'], false],
      ['pull_request', 'unlabeled', 'run e2e', ['merge on pass'], false],
      ['push', undefined, undefined, [], false],
      ['merge_group', 'checks_requested', undefined, [], false],
      ['workflow_dispatch', undefined, undefined, [], false],
    ] as const) {
      const runs = runInNewContext(guard, {
        always: () => true,
        contains,
        labels,
        github: { event_name, event: { action, label: { name: label } } },
        needs: { reuse: { result: reuse } },
      });
      assert.equal(runs, waits, `${event_name} ${action} ${label} [${labels}]`);
    }
  }
});

test('rerunning only the gate fails and says to rerun all jobs', (t) => {
  const guard = expression(/- name: Explain a rerun of the gate alone\n +if: (.+)\n/);
  for (const [confirmed, explains] of [
    [undefined, false],
    ['', false],
    ['1', true],
    ['2', false],
  ] as const) {
    const context = {
      github: { run_attempt: '2' },
      needs: { waiting: { outputs: { confirmed } } },
    };
    assert.equal(Boolean(runInNewContext(guard, context)), explains);
  }
  const script = workflow
    .match(/- name: Explain a rerun of the gate alone\n[\s\S]*? run: \|\n((?: {10}.*\n)+)/)?.[1]
    ?.replace(/^ {10}/gm, '');
  assert.ok(script);
  const directory = mkdtempSync(join(tmpdir(), 'gate-rerun-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const summary = join(directory, 'summary');
  const result = spawnSync('bash', ['-e', '-c', script], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH, GITHUB_STEP_SUMMARY: summary },
  });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /^::error::.*Use "Re-run all jobs"/);
  assert.match(readFileSync(summary, 'utf8'), /Use "Re-run all jobs"/);
});

test('a replaced draft run stays silent, and validation never does', () => {
  const guard = expression(/ {2}gate:\n(?: {4}.*\n)*? {4}if: (.+)\n/);
  for (const isCancelled of [true, false]) {
    for (const reuse of ['success', 'failure', 'cancelled', 'skipped']) {
      for (const confirmed of [undefined, '', '1', '2']) {
        const context = {
          github: { event_name: 'pull_request', run_attempt: '2' },
          always: () => true,
          cancelled: () => isCancelled,
          needs: { reuse: { result: reuse, outputs: {} }, waiting: { outputs: { confirmed } } },
        };
        const reports = runInNewContext(guard, context);
        const silent = reuse === 'skipped' || (isCancelled && confirmed === '2');
        assert.equal(reports, !silent);
        if (silent) assert.notEqual(runInNewContext(gateName, context), 'validation');
      }
    }
  }
});

test('only an approved run in which nothing failed settles an older red draft check', () => {
  const guard = expression(/ {2}settled:\n(?: {4}.*\n)*? {4}if: \$\{\{ (.+) \}\}\n/);
  const name = expression(/ {2}settled:\n {4}name: \$\{\{ (.+) \}\}\n/);
  const settles = (overrides: object) => {
    const context = {
      failure: () => false,
      cancelled: () => false,
      contains: (values: string[], value: string) => values.includes(value),
      labels: ['merge on pass'],
      github: { event_name: 'pull_request' },
      needs: { reuse: { result: 'success' } },
      ...overrides,
    };
    return [runInNewContext(guard, context), runInNewContext(name, context)];
  };
  assert.deepEqual(settles({}), [true, 'checks before approval']);
  // On a draft it must not share the gate's name, even skipped.
  assert.deepEqual(settles({ labels: ['run e2e'] }), [false, 'settled checks']);
  for (const overrides of [
    { failure: () => true },
    { cancelled: () => true },
    { needs: { reuse: { result: 'skipped' } } },
    { github: { event_name: 'push' } },
  ]) {
    assert.equal(settles(overrides)[0], false);
  }
});

test('any validation that could still allow a merge keeps the strict name', async () => {
  const script = workflow.match(/id: standing\n[\s\S]*?script: \|\n((?: {12}.*\n)+)/)?.[1];
  assert.ok(script);
  const confirmed = async (conclusions: (string | null)[]) => {
    const outputs: Record<string, unknown> = {};
    const listForRef = () => {};
    await runInNewContext(`(async () => {${script}})()`, {
      process: { env: { GITHUB_RUN_ATTEMPT: '2' } },
      context: {
        repo: { owner: 'example', repo: 'bounce' },
        payload: { pull_request: { head: { sha: 'abc' } } },
      },
      core: {
        info: () => {},
        setOutput: (key: string, value: unknown) => {
          outputs[key] = value;
        },
      },
      github: {
        rest: { checks: { listForRef } },
        paginate: async (method: unknown, options: Record<string, unknown>) => {
          assert.equal(method, listForRef);
          // Every attempt and every run on the PR's head, not on its merge commit.
          assert.equal(options.ref, 'abc');
          assert.equal(options.check_name, 'validation');
          assert.equal(options.filter, 'all');
          return conclusions.map((conclusion) => ({ conclusion, status: 'x', html_url: '' }));
        },
      },
    });
    return outputs.confirmed;
  };
  assert.equal(await confirmed([]), '2');
  assert.equal(await confirmed(['failure', 'cancelled', 'timed_out']), '2');
  for (const conclusion of ['success', 'neutral', 'skipped', 'action_required', 'stale', null]) {
    assert.equal(await confirmed([conclusion]), '');
    // A later failure may not be the one GitHub reads.
    assert.equal(await confirmed(['failure', conclusion, 'failure']), '');
  }
});

test('a manual run is validation only for a commit known to be on main', () => {
  assert.match(workflow, /on_main: \$\{\{ steps\.main\.outputs\.contains \}\}/);
  const guard = expression(/ {2}gate:\n(?: {4}.*\n)*? {4}if: (.+)\n/);
  const gate = (event_name: string, result: string, on_main?: string, isCancelled = false) => {
    const context = {
      github: { event_name, run_attempt: '2' },
      always: () => true,
      cancelled: () => isCancelled,
      needs: { reuse: { result, outputs: { on_main } }, waiting: { outputs: {} } },
    };
    return [runInNewContext(guard, context), runInNewContext(gateName, context)];
  };
  for (const result of ['success', 'failure', 'cancelled']) {
    for (const isCancelled of [false, true]) {
      assert.deepEqual(gate('workflow_dispatch', result, 'true', isCancelled), [
        true,
        'validation',
      ]);
      // A skipped, failed or cancelled lookup has no output.
      for (const onMain of [undefined, '', 'false']) {
        assert.deepEqual(gate('workflow_dispatch', result, onMain, isCancelled), [
          true,
          'manual checks',
        ]);
      }
      // No other event looks, and each still reports the required check.
      for (const event of ['push', 'merge_group', 'pull_request']) {
        assert.deepEqual(gate(event, result, undefined, isCancelled), [true, 'validation']);
      }
    }
  }
});

test('the lookup goes by the commit, and a failed one neither says yes nor fails CI', async () => {
  const step = workflow.match(/ {6}- name: Look for a manually.*\n(?: {8}.*\n)+/)?.[0];
  const script = step?.match(/script: \|\n((?: {12}.*\n)+)/)?.[1];
  assert.ok(step && script);
  assert.match(step, /^ {8}id: main$/m);
  assert.match(step, /^ {8}if: github\.event_name == 'workflow_dispatch'$/m);
  // A release waits for this run and rejects one that failed.
  assert.match(step, /^ {8}continue-on-error: true$/m);
  const contains = async (ref: string, status: string | Error) => {
    const outputs: Record<string, unknown> = {};
    const compareCommitsWithBasehead = async (options: Record<string, unknown>) => {
      assert.equal(options.basehead, 'refs/heads/main...abc');
      if (status instanceof Error) throw status;
      return { data: { status } };
    };
    const run = runInNewContext(`(async () => {${script}})()`, {
      context: { repo: { owner: 'example', repo: 'bounce' }, sha: 'abc', ref },
      core: {
        info: () => {},
        setOutput: (key: string, value: unknown) => {
          outputs[key] = value;
        },
      },
      github: { rest: { repos: { compareCommitsWithBasehead } } },
    });
    if (status instanceof Error) await assert.rejects(run);
    else await run;
    return outputs.contains;
  };
  // A tag gets the same answer as a branch: yes for a release, no on a PR's commit.
  for (const ref of ['refs/heads/main', 'refs/heads/feature', 'refs/tags/v1.2.3']) {
    assert.equal(await contains(ref, 'identical'), true);
    assert.equal(await contains(ref, 'behind'), true);
    assert.equal(await contains(ref, 'ahead'), false);
    assert.equal(await contains(ref, 'diverged'), false);
    assert.equal(await contains(ref, new Error('Not Found')), undefined);
  }
});

test('only an approved PR records the evidence main and releases accept', () => {
  const guard = expression(/- name: Validated PR .+\n +if: (.+)\n/);
  for (const labels of [[], ['run e2e'], ['merge on pass']]) {
    const records = runInNewContext(guard, {
      contains: (values: string[], value: string) => values.includes(value),
      labels,
      github: { event_name: 'pull_request' },
      needs: { reuse: { outputs: { parent: 'abc' } } },
    });
    assert.equal(records, labels.includes('merge on pass'));
  }
});

test('unrelated labels cannot cancel tests or issue a passing validation check', () => {
  assert.match(workflow, /types: \[opened, synchronize, reopened, labeled, unlabeled\]/);
  const group = workflow.match(/group: ci-\$\{\{ (.+) \}\}/)?.[1];
  const guard = workflow.match(/reuse:\n {4}if: \$\{\{ (.+) \}\}/)?.[1];
  assert.ok(group && guard);
  for (const label of ['', 'maintenance', 'ai review', 'run e2e', 'merge on pass']) {
    const relevant = !label || label === 'run e2e' || label === 'merge on pass';
    const context = {
      github: {
        event_name: 'pull_request',
        event: { label: label ? { name: label } : undefined, pull_request: { number: 7 } },
        run_id: 100,
        run_attempt: '1',
      },
      format: (_pattern: string, n: number) => `pr-${n}`,
      needs: {
        reuse: { result: relevant ? 'success' : 'skipped', outputs: {} },
        waiting: { outputs: {} },
      },
    };
    assert.equal(runInNewContext(group, context), relevant ? 'pr-7' : 100);
    assert.equal(runInNewContext(guard, context), relevant);
    assert.equal(runInNewContext(gateName, context) === 'validation', relevant);
  }
});

test('only approval or a full test request starts PR E2E', () => {
  const expression = workflow.match(/^\s+E2E_REQUESTED: \$\{\{ (steps\..+) \}\}$/m)?.[1];
  assert.ok(expression);
  assert.match(
    workflow,
    /FORCE_FULL: \$\{\{ contains\(github.event.pull_request.labels.\*.name, 'run e2e'\) \}\}/,
  );
  assert.match(
    workflow,
    /MERGE_APPROVED: \$\{\{ contains\(github.event.pull_request.labels.\*.name, 'merge on pass'\) \}\}/,
  );
  for (const event of ['pull_request', 'push', 'workflow_dispatch', 'merge_group']) {
    for (const labels of [
      [],
      ['maintenance'],
      ['run e2e'],
      ['merge on pass'],
      ['run e2e', 'merge on pass'],
    ]) {
      for (const scope of ['full', 'docs', 'web', 'native', 'server', 'specs']) {
        const requested = runInNewContext(
          expression.replaceAll('github.event.pull_request.labels.*.name', 'labels'),
          {
            github: { event_name: event },
            steps: { scope: { outputs: { scope } } },
            labels,
            contains: (values: string[], value: string) => values.includes(value),
          },
        );
        assert.equal(
          requested,
          !['docs', 'native'].includes(scope) &&
            (event !== 'pull_request' ||
              labels.includes('run e2e') ||
              labels.includes('merge on pass')),
        );
      }
    }
  }
});

test('only the integration files run again in Docker, on one server or full shard', () => {
  const command = workflow.match(
    /- if: (.+)\n +run: \.\/scripts\/dev\.sh exec pnpm --filter @bounce\/server test \.integration\.test\.ts/,
  );
  assert.ok(command);
  assert.doesNotMatch(workflow, /dev\.sh test\b/);
  for (const scope of ['web', 'server', 'full', 'specs']) {
    const shards: (string | number)[][] = ['desktop', 'android', 'selected'].flatMap((PROJECT) =>
      [1, 2]
        .filter((shard) =>
          runInNewContext(command[1], {
            env: { PROJECT },
            matrix: { shard },
            needs: { reuse: { outputs: { scope } } },
          }),
        )
        .map((shard) => [PROJECT, shard]),
    );
    assert.deepEqual(shards, ['server', 'full'].includes(scope) ? [['android', 1]] : []);
  }
});

test('the check runner only tests and builds affected packages', (t) => {
  const path = mkdtempSync(join(tmpdir(), 'ci-check-'));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  for (const program of ['pnpm', 'node']) {
    writeFileSync(join(path, program), '#!/bin/sh\necho "$@"\n', { mode: 0o755 });
  }
  const run = (scope: string) =>
    spawnSync('bash', [new URL('./ci-check.sh', import.meta.url).pathname, scope], {
      cwd: path,
      encoding: 'utf8',
      env: { PATH: `${path}:${process.env.PATH}` },
    });
  const common = ['brand:check', 'lint', 'typecheck', '--test scripts/*.test.ts'];
  for (const scope of ['full', 'docs', 'merged', 'web', 'server', 'specs', 'native']) {
    const result = run(scope);
    assert.equal(result.status, 0);
    const [shared, ...commands] = result.stdout.trim().split('\n');
    assert.equal(shared, 'scripts/foundation.ts check --remote');
    if (['full', 'docs', 'merged'].includes(scope)) assert.deepEqual(commands, ['check']);
    else if (scope === 'specs' || scope === 'native') assert.deepEqual(commands, common);
    else
      assert.deepEqual(commands, [
        ...common,
        `--filter @bounce/${scope} test`,
        `--filter @bounce/${scope} build`,
      ]);
  }
  assert.equal(run('unknown').status, 1);
});

test('all Postgres-dependent tests are included by the Docker filter', () => {
  const paths = globSync('apps/server/src/**/*.test.ts');
  assert.ok(paths.length > 0);
  for (const path of paths) {
    if (/\b(BOUNCE_TEST_POSTGRES|testPostgres)\b/.test(readFileSync(path, 'utf8'))) {
      assert.ok(path.endsWith('.integration.test.ts'), path);
    }
  }
});

test('the full suite runs on main on a schedule, which is what lets a merge run only check', (t) => {
  assert.ok(hasSchedule(workflow));
  const cron = workflow.match(/- cron: '(\d+) ([\d,]+) \* \* \*'/);
  assert.ok(cron);
  const hours = cron[2].split(',').map(Number);
  assert.deepEqual(
    hours.map((hour) => hour - hours[0]),
    [0, 4, 8, 12, 16, 20],
  );
  assert.match(workflow, /id: exact\n +if: .*github\.event_name == 'schedule'\n/);

  const e2e = expression(/^\s+E2E_REQUESTED: \$\{\{ (steps\..+) \}\}$/m);
  const requested = (event_name: string, scope: string) =>
    runInNewContext(e2e, {
      github: { event_name },
      steps: { scope: { outputs: { scope } } },
      labels: [],
      contains: () => false,
    });
  assert.equal(requested('push', 'merged'), false);
  assert.equal(requested('schedule', 'full'), true);
  const android = expression(/android-build:\n(?: {4}.*\n)*? {4}if: (.+)\n/);
  const builds = (scope: string) =>
    runInNewContext(android, {
      needs: { reuse: { outputs: { run_checks: 'true', scope } } },
      contains: (values: string[], value: string) => values.includes(value),
      fromJSON: JSON.parse,
    });
  assert.deepEqual([builds('merged'), builds('full')], [false, true]);

  // A merge still looks for the PR's result first, and never does so for a full run.
  const script = workflow.match(/id: ci\n[\s\S]*?run: \|\n((?: {10}.*\n)+)/)?.[1];
  assert.ok(script);
  const cwd = mkdtempSync(join(tmpdir(), 'ci-decide-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  writeFileSync(join(cwd, 'node'), '#!/bin/sh\necho reuse=asked >> "$GITHUB_OUTPUT"\n', {
    mode: 0o755,
  });
  const decide = (env: Record<string, string>) => {
    const output = join(cwd, 'output');
    writeFileSync(output, '');
    const { status, stderr } = spawnSync('bash', ['-e', '-c', script], {
      encoding: 'utf8',
      // With a socket as its input, bash would read the user's own startup files.
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        PATH: `${cwd}:${process.env.PATH}`,
        GITHUB_OUTPUT: output,
        GITHUB_RUN_ATTEMPT: '1',
        ...env,
      },
    });
    assert.equal(status, 0, stderr);
    return readFileSync(output, 'utf8').trim().split('\n')[1];
  };
  const merge = { SCOPE: 'merged', E2E_REQUESTED: 'false', SINGLE_PUSH: 'true' };
  assert.equal(decide(merge), 'reuse=asked');
  assert.equal(decide({ ...merge, SINGLE_PUSH: 'false' }), 'run_checks=true');
  assert.equal(decide({ ...merge, GITHUB_RUN_ATTEMPT: '2' }), 'run_checks=true');
  assert.equal(decide({ ...merge, NEEDS_CHECKS: 'false' }), 'run_checks=false');
  const scheduled = { SCOPE: 'full', E2E_REQUESTED: 'true', SINGLE_PUSH: 'false' };
  assert.equal(decide(scheduled), 'run_checks=true');
});

test('a merge passes `validation` on check alone, and nothing else gets that plan', () => {
  const scheduled = hasSchedule(workflow);
  const web = 'M\0apps/web/src/main.tsx\0';
  assert.equal(changeScope(web, 'push', false, scheduled).scope, 'merged');
  assert.equal(changeScope('', 'push', false, scheduled).scope, 'merged');
  assert.equal(changeScope('M\0docs/ci.md\0', 'push', false, scheduled).scope, 'docs');
  assert.equal(changeScope(web, 'pull_request', false, scheduled).scope, 'web');
  assert.equal(changeScope('M\0package.json\0', 'pull_request', false, scheduled).scope, 'full');
  for (const event of ['schedule', 'workflow_dispatch', 'merge_group']) {
    assert.equal(changeScope(web, event, false, scheduled).scope, 'full');
  }

  const skipped = {
    MERGE_APPROVED: 'false',
    NATIVE_RESULT: 'skipped',
    DESKTOP_RESULT: 'skipped',
    ANDROID_RESULT: 'skipped',
  };
  const merge = { ...skipped, EVENT_NAME: 'push', SCOPE: 'merged', E2E_REQUESTED: 'false' };
  const result = validate(merge);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /not a full pass/);
  assert.equal(validate({ ...merge, CHECK_RESULT: 'failure' }).status, 1);
  assert.equal(validate({ ...merge, EVENT_NAME: 'pull_request' }).status, 1);
  assert.equal(validate({ ...merge, EVENT_NAME: 'schedule' }).status, 1);
  assert.equal(validate({ ...skipped, EVENT_NAME: 'schedule' }).status, 1);

  for (const event_name of ['push', 'schedule']) {
    const name = runInNewContext(gateName, {
      github: { event_name, run_attempt: '1' },
      needs: { reuse: { result: 'success', outputs: {} }, waiting: { outputs: {} } },
    });
    assert.equal(name, 'validation');
  }
});

test('failures are repeated only once, on the first attempt of a full run on main', () => {
  const guard = expression(/ {2}repeat-failures:\n(?: {4}.*\n)*? {4}if: \$\{\{ (.+) \}\}\n/);
  // docs/ci.md and foundation's tools/watch-full-runs.ts go by this name.
  assert.match(workflow, / {2}repeat-failures:\n {4}name: repeat failures\n/);
  const repeats = (overrides: {
    event_name?: string;
    run_attempt?: string;
    outputs?: object;
    result?: string;
    isCancelled?: boolean;
  }) =>
    runInNewContext(guard.replace('needs.*.result', 'results'), {
      cancelled: () => overrides.isCancelled ?? false,
      contains: (values: string[], value: string) => values.includes(value),
      results: ['success', overrides.result ?? 'failure'],
      github: {
        event_name: overrides.event_name ?? 'schedule',
        run_attempt: overrides.run_attempt ?? '1',
      },
      needs: { reuse: { outputs: { run_checks: 'true', scope: 'full', ...overrides.outputs } } },
    });
  assert.equal(repeats({}), true);
  assert.equal(repeats({ event_name: 'workflow_dispatch', outputs: { on_main: 'true' } }), true);
  assert.equal(repeats({ event_name: 'workflow_dispatch' }), false);
  for (const event_name of ['pull_request', 'push', 'merge_group']) {
    assert.equal(repeats({ event_name }), false);
  }
  assert.equal(repeats({ run_attempt: '2' }), false);
  assert.equal(repeats({ isCancelled: true }), false);
  assert.equal(repeats({ outputs: { run_checks: 'false' } }), false);
  for (const result of ['success', 'skipped', 'cancelled']) {
    assert.equal(repeats({ result }), false);
  }
});

/** What a step of ci.yml gets as this variable, given what the jobs and steps before it wrote. */
function stepEnv(step: string, name: string, context: object): string {
  const text = workflow.match(new RegExp(` {6}- ${step}\\n(?: {8}.*\\n)+`))?.[0];
  const source = text?.match(new RegExp(`^ {10}${name}: \\$\\{\\{ (.+) \\}\\}$`, 'm'))?.[1];
  assert.ok(source, `${name} in ${step}`);
  return runInNewContext(source, context) ?? '';
}
const decideStep = 'name: Decide whether to reuse CI';
const gateStep = 'name: Require completed validation';

/** What becomes of `android=false`, or of no answer, from the step that runs change-scope.ts. */
function androidPlan(answer?: string, scope = 'full', run_checks = 'true') {
  const output = expression(/^ {6}android: \$\{\{ (steps\..+) \}\}$/m);
  const android = runInNewContext(output, { steps: { scope: { outputs: { android: answer } } } });
  const needs = { reuse: { outputs: { run_checks, scope, android: android ?? '' } } };
  const guard = expression(/android-build:\n(?: {4}.*\n)*? {4}if: (.+)\n/);
  const builds = runInNewContext(guard, {
    needs,
    contains: (values: string[], value: string) => values.includes(value),
    fromJSON: JSON.parse,
  });
  return { builds, BUILD_ANDROID: stepEnv(gateStep, 'BUILD_ANDROID', { needs }) };
}

test('only a plan that says so leaves out the Android build, and the gate hears of it', () => {
  for (const scope of ['full', 'web', 'native']) {
    assert.deepEqual(androidPlan('false', scope), { builds: false, BUILD_ANDROID: 'false' });
    // change-scope.ts writes nothing when the build is needed, and nothing if it breaks.
    for (const answer of [undefined, '', 'true']) {
      const plan = androidPlan(answer, scope);
      assert.equal(plan.builds, true, `${scope} ${answer}`);
      assert.notEqual(plan.BUILD_ANDROID, 'false');
    }
    assert.equal(androidPlan(undefined, scope, 'false').builds, false);
  }
  // The label has to reach the step that plans, not only the gate.
  assert.match(workflow, / {6}- id: scope\n {8}env:\n(?: {10}.*\n)*? {10}FORCE_FULL: .*'run e2e'/);
});

test('validation accepts a skipped Android build only on a PR whose plan leaves it out', () => {
  const { BUILD_ANDROID } = androidPlan('false');
  const waiting = { BEFORE_APPROVAL: 'true', MERGE_APPROVED: 'false', PR_APPROVED_NOW: '' };
  for (const SCOPE of ['full', 'web']) {
    const plan = { SCOPE, BUILD_ANDROID, NATIVE_RESULT: 'skipped' };
    const result = validate(plan);
    assert.equal(result.status, 0, SCOPE);
    assert.match(result.stdout, /No Android build: this PR changes nothing that it uses/);
    assert.equal(validate({ ...plan, ...waiting }).status, 0, SCOPE);
    // Everything else is still required, and so is a build that ran after all.
    for (const key of ['CHECK_RESULT', 'DESKTOP_RESULT', 'ANDROID_RESULT', 'NATIVE_RESULT']) {
      for (const value of ['failure', 'cancelled', '']) {
        assert.equal(validate({ ...plan, [key]: value }).status, 1, `${SCOPE} ${key}=${value}`);
      }
    }
    // The plan expects the build.
    for (const answer of [undefined, '', 'true']) {
      const expected = { ...plan, BUILD_ANDROID: androidPlan(answer, SCOPE).BUILD_ANDROID };
      for (const NATIVE_RESULT of ['skipped', 'cancelled', 'failure', '']) {
        assert.equal(validate({ ...expected, NATIVE_RESULT }).status, 1, NATIVE_RESULT);
        assert.equal(validate({ ...expected, ...waiting, NATIVE_RESULT }).status, 1);
      }
      assert.equal(validate({ ...expected, NATIVE_RESULT: 'success' }).status, 0);
    }
  }
  const skipped = { BUILD_ANDROID, NATIVE_RESULT: 'skipped' };
  assert.equal(validate({ ...skipped, FORCE_FULL: 'true' }).status, 1);
  assert.equal(validate({ ...skipped, SCOPE: 'native', E2E_REQUESTED: 'false' }).status, 1);
  for (const EVENT_NAME of ['push', 'schedule', 'workflow_dispatch', 'merge_group']) {
    assert.equal(validate({ ...skipped, EVENT_NAME }).status, 1, EVENT_NAME);
  }
});

test('a merge reuses a PR without an Android build only if it needs none itself', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'ci-android-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const [commit, head, parent, tree] = ['a', 'b', 'c', 'd'].map((digit) => digit.repeat(40));
  const done = (name: string, conclusion = 'success', steps: object[] = []) => ({
    name,
    status: 'completed',
    conclusion,
    steps,
  });
  const marker = `Validated PR 7 on ${parent} with tree ${tree} using full at ${head}`;
  const answers = {
    pulls: [
      {
        number: 7,
        merged_at: 'now',
        merge_commit_sha: commit,
        base: { ref: 'main' },
        head: { sha: head },
      },
    ],
    runs: {
      workflow_runs: [
        { id: 1, head_sha: head, path: '.github/workflows/ci.yml', event: 'pull_request' },
      ].map((run) => ({ ...run, status: 'completed', conclusion: 'success' })),
    },
    jobs: {
      jobs: [
        done('check', 'success', [done(`Full CI for PR 7 at ${head}`)]),
        done('android build', 'skipped'),
        done('e2e (desktop)'),
        done('e2e (android)'),
        done('validation', 'success', [done(marker)]),
      ],
    },
  };
  for (const [name, answer] of Object.entries(answers)) {
    writeFileSync(join(cwd, name), JSON.stringify(answer));
  }
  // Stands in for GitHub, whose addresses end in /pulls, /runs?… and /jobs?….
  const gh = '#!/bin/sh\nexec cat "$(dirname "$0")/$(basename "$2" | cut -d "?" -f 1)"\n';
  writeFileSync(join(cwd, 'gh'), gh, { mode: 0o755 });
  const reuses = (expected_android?: string) => {
    const output = join(cwd, 'output');
    writeFileSync(output, '');
    const steps = { scope: { outputs: { expected_android } } };
    const { status, stderr } = spawnSync(
      process.execPath,
      [new URL('./pr-ci-reuse.ts', import.meta.url).pathname],
      {
        encoding: 'utf8',
        env: {
          PATH: `${cwd}:${process.env.PATH}`,
          GITHUB_OUTPUT: output,
          GITHUB_REPOSITORY: 'example/bounce',
          GITHUB_EVENT_NAME: 'push',
          GITHUB_SHA: commit,
          BEFORE: parent,
          TREE: tree,
          EXPECTED_SCOPE: 'full',
          EXPECTED_ANDROID: stepEnv(decideStep, 'EXPECTED_ANDROID', { steps }),
        },
      },
    );
    assert.equal(status, 0, stderr);
    return readFileSync(output, 'utf8');
  };
  assert.equal(reuses('false'), 'run_checks=false\npr_ci_source=1\n');
  for (const answer of [undefined, '', 'true']) assert.equal(reuses(answer), 'run_checks=true\n');
});

test('the rules know what the Android build of this app starts from', () => {
  // A script named here would also have to be named in change-scope.ts, which is shared.
  const job = workflow.match(/ {2}android-build:\n(?: {4}.*\n|\n)+/)?.[0].replace(/^ *#.*$/gm, '');
  assert.ok(job);
  assert.match(job, /@bounce\/web android:sync/);
  assert.doesNotMatch(job, /scripts\/|\.(ts|mjs|sh)\b/);

  const setup = [
    ...globSync('apps/web/{package.json,*.config.ts,android/**/*.gradle}'),
    ...['scripts/build-channel.ts', 'scripts/dev-server.ts'],
  ];
  assert.ok(setup.includes('apps/web/vite.config.ts') && setup.length >= 8);
  // Only what these files name counts, and reading them here needs no Git checkout.
  const find = (pattern: string) => {
    const rule = new RegExp(pattern.replaceAll('[:alnum:]', 'A-Za-z0-9'), 'm');
    return setup.filter((path) => rule.test(readFileSync(path, 'utf8')));
  };
  const builds = (path: string) =>
    needsAndroid(`M\0${path}\0`, 'pull_request', false, hasSchedule(workflow), find);
  for (const path of [
    'apps/web/android/app/src/main/java/org/iloni/bounce/ReminderAlarms.java',
    'apps/web/public/preview/favicon.ico',
    'bounce-brand/wordmarks/bounce-wordmark-tokens.json',
    'packages/shared/src/releases.ts',
    'scripts/build-channel.ts',
    'patches/@tanstack__db-sqlite-persistence-core@0.2.23.patch',
  ]) {
    assert.equal(builds(path), true, path);
  }
  for (const path of [
    'apps/web/src/lib/nativeReminders.ts',
    'apps/server/src/index.ts',
    'packages/shared/src/engine/reminders.ts',
    'scripts/dev.sh',
  ]) {
    assert.equal(builds(path), false, path);
  }

  // The rules look no further than the files the setup names. If one of those imported another,
  // a PR that changes only that other file would go without the build.
  const imports = (path: string) =>
    [...readFileSync(path, 'utf8').matchAll(/(?:from|import) '(\.[^']+)'/g)].map(([, file]) =>
      normalize(join(path, '..', file)),
    );
  const named = setup.flatMap(imports).filter((path) => !setup.includes(path));
  assert.deepEqual(named, ['packages/shared/src/releases.ts']);
  for (const path of named) assert.deepEqual(imports(path), [], path);
});
