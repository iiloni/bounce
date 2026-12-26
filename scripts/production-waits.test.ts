import assert from 'node:assert/strict';
import { test } from 'node:test';
import { interruption, until, within } from './production-waits.ts';

const never = () => new Promise<never>(() => {});

test('a wait gives the answer it was for', async () => {
  let asked = 0;
  assert.equal(await within('an answer', Promise.resolve('yes')), 'yes');
  assert.equal(await until('the second answer', async () => ++asked === 2 && 'yes', 2000), 'yes');
});

test('a wait ends and names its step when nothing ever answers', async () => {
  await assert.rejects(within('the page answers', never(), 50), /Timed out .*: the page answers/);
  await assert.rejects(until('the check ends', never, 50), /Timed out .*: the check ends/);
});

test('a wait that ran out of time says what the last try met', async () => {
  const refused = async () => assert.fail('refused');
  await assert.rejects(until('the server answers', refused, 50), /the server answers \(refused\)/);
});

// Last: the run is stopped for good.
test('stopping the run ends the waits under way and any after them', async () => {
  const waiting = [within('one', never()), until('another', never)];
  const stopped = Promise.all(waiting.map((wait) => assert.rejects(wait, /Interrupted by SIGINT/)));
  interruption.abort(new Error('Interrupted by SIGINT'));
  await stopped;
  await assert.rejects(within('a later one', never()), /Interrupted by SIGINT/);
});
