import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

// scripts/chosen-e2e.test.ts covers the script behind this workflow, and is shared with the other
// apps. These read this app's own workflows.
const read = (name: string) =>
  readFileSync(new URL(`../.github/workflows/${name}`, import.meta.url), 'utf8');
const workflow = read('e2e.yml');
const ci = read('ci.yml');

test('the workflow only starts by hand, reads only, and writes no cache', () => {
  assert.match(workflow, /^on:\n {2}workflow_dispatch:\n {4}inputs:\n/m);
  assert.doesNotMatch(workflow, /^ {2}(push|pull_request|schedule|workflow_call|workflow_run)\b/m);
  assert.deepEqual(workflow.match(/^ *permissions:\n.*\n/gm), ['permissions:\n  contents: read\n']);
  assert.doesNotMatch(workflow, /secrets\.|cache-to:|^ *cache:|actions\/cache@/m);
  assert.match(workflow, /cache-binary: false/);
});

test('inputs only reach the shell through the environment', () => {
  const lines = workflow.split('\n').filter((line) => line.includes('inputs.'));
  for (const line of lines) assert.match(line, /^(run-name| {2}[A-Z_]+): /, line);
});

test('no job takes a name that CI, a release or branch protection looks for', () => {
  const jobs = (text: string) => {
    const body = text.slice(text.indexOf('\njobs:'));
    return [...body.matchAll(/^ {2}([\w-]+):$|^ {4}name: (.+)$/gm)].map((m) => m[1] ?? m[2]);
  };
  const taken = jobs(ci);
  assert.ok(taken.includes('check') && taken.includes('e2e (desktop)'));
  assert.ok(jobs(workflow).length >= 6);
  for (const name of jobs(workflow)) {
    assert.ok(!taken.includes(name), name);
    assert.doesNotMatch(name, /validation|checks/);
  }
});

// Fewer would hide the flakes that only a busy machine shows.
test('as many tests run at once as in the browser jobs of CI', () => {
  const layouts = ci.match(/dev\.sh e2e --project=\$PROJECT .*--workers=(\d+)$/m)?.[1];
  assert.ok(layouts);
  assert.equal(workflow.match(/^ {2}WORKERS: (\d+)$/m)?.[1], layouts);
});

// A key or an action that differs would miss the caches that CI writes.
test('actions, the browser cache and the image cache are those of CI', () => {
  const pins = (text: string) =>
    [...text.matchAll(/uses: ([\w-]+\/[\w-]+)\S*@(\S+ # \S+)/g)].map((m) => `${m[1]}@${m[2]}`);
  assert.ok(pins(workflow).length >= 8);
  for (const pin of pins(workflow)) assert.ok(pins(ci).includes(pin), pin);
  for (const cache of [/key: playwright-.*/, /--cache-from [\w=,-]+/]) {
    const own = workflow.match(cache)?.[0];
    assert.ok(own && ci.includes(own), String(cache));
  }
});

// The build is a command, so the test above, which looks for the input of an action, misses it.
test('the build of chosen E2E tests writes no cache', () => {
  assert.match(ci, /--cache-to\b/);
  assert.match(workflow, /--cache-from\b/);
  assert.doesNotMatch(workflow, /--cache-to\b/);
});
