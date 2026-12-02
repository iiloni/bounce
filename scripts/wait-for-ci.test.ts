import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ciToReuse, passedCi } from './wait-for-ci.ts';

const sha = 'a'.repeat(40);
const run = {
  id: 1,
  head_sha: sha,
  head_branch: 'main',
  path: '.github/workflows/ci.yml',
  event: 'push',
  status: 'completed',
  conclusion: 'success',
  html_url: 'https://github.com/example/bounce/actions/runs/1',
};
const jobs = ['check', 'android build', 'e2e (desktop)', 'e2e (android)'].map((name) => ({
  name,
  status: 'completed',
  conclusion: 'success',
}));

test('a completed run with all four required jobs is reused', async () => {
  const inspected: number[] = [];
  const readJobs = async (id: number) => {
    inspected.push(id);
    return { jobs };
  };
  assert.equal(await passedCi(sha, { workflow_runs: [run] }, readJobs), run.html_url);
  const manual = { ...run, event: 'workflow_dispatch', head_branch: 'feature' };
  assert.equal(await passedCi(sha, { workflow_runs: [manual] }, readJobs), run.html_url);
  assert.deepEqual(inspected, [run.id, run.id]);
});

test('other commits, branches, events and workflows cannot supply CI', async () => {
  for (const other of [
    { head_sha: 'b'.repeat(40) },
    { head_branch: 'feature' },
    { event: 'pull_request' },
    { path: '.github/workflows/other.yml' },
  ]) {
    const readJobs = async () => assert.fail('Unrelated CI must not be inspected');
    assert.equal(await passedCi(sha, { workflow_runs: [{ ...run, ...other }] }, readJobs), null);
  }
});

test('unfinished, failed, cancelled or skipped CI is not reused', async () => {
  for (const state of [
    { status: 'in_progress', conclusion: null },
    { conclusion: 'failure' },
    { conclusion: 'cancelled' },
    { conclusion: 'skipped' },
  ]) {
    const readJobs = async () => assert.fail('Unsuccessful CI must not be inspected');
    assert.equal(await passedCi(sha, { workflow_runs: [{ ...run, ...state }] }, readJobs), null);
  }
});

test('CI reuse finds the actual tested run behind duplicate requests with skipped jobs', async () => {
  const input = {
    workflow_runs: [{ ...run, id: 2, event: 'workflow_dispatch', head_branch: 'feature' }, run],
  };
  const readJobs = async (id: number) => ({ jobs: id === 1 ? jobs : [] });
  assert.equal(await ciToReuse(sha, input, readJobs, 3, 1), run.html_url);
});

test('an overall green run must include successful checks and both E2E projects', async () => {
  // A documentation-only push is green without E2E, so it proves nothing here.
  for (const required of jobs) {
    for (const invalid of [
      jobs.filter((job) => job !== required),
      jobs.map((job) => (job === required ? { ...job, conclusion: 'skipped' } : job)),
      jobs.map((job) => (job === required ? { ...job, status: 'in_progress' } : job)),
    ]) {
      const readJobs = async () => ({ jobs: invalid });
      assert.equal(await passedCi(sha, { workflow_runs: [run] }, readJobs), null);
    }
  }
});

test('a queued duplicate does not retry failed CI, but an explicit rerun can', async () => {
  const input = {
    workflow_runs: [
      { ...run, conclusion: 'failure' },
      { ...run, id: 2, status: 'in_progress', conclusion: null },
    ],
  };
  const readJobs = async () => {
    assert.fail('There is no successful run to inspect');
  };
  await assert.rejects(ciToReuse(sha, input, readJobs, 2, 1), /Rerun the failed CI explicitly/);
  assert.equal(await ciToReuse(sha, input, readJobs, 2, 2), null);
});
