import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FinishedWrites, finishedWrites } from './finishedWrites';

const locks = new Set<string>();
const withLocks = {
  request: (name: string, callback: () => Promise<void>) => {
    locks.add(name);
    return callback().finally(() => locks.delete(name));
  },
  query: async () => ({ held: [...locks, 'another'].map((name) => ({ name })) }),
};
const useLocks = (value: object | undefined) =>
  Object.defineProperty(navigator, 'locks', { configurable: true, value });

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  locks.clear();
});
afterEach(() => {
  useLocks(undefined);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** An outbox that takes nothing out until `works`. */
function open(outbox: string) {
  const device = {
    works: false,
    removed: [] as string[],
    remove: vi.fn(async (id: string) => {
      if (!device.works) throw new DOMException('Lost', 'UnknownError');
      device.removed.push(id);
    }),
    isDeleted: () => false,
    untilStays: async () => {},
  };
  return { device, finished: new FinishedWrites(outbox, device) };
}

it.each([
  ['with Web Locks', withLocks],
  ['without them', undefined],
])('names what is done and still stored, in its own outbox only, %s', async (_, available) => {
  useLocks(available);
  const { device, finished } = open('mine');
  open('other');
  await finished.finish('1');
  await finished.finish('2');
  expect(await finishedWrites('mine')).toEqual(new Set(['1', '2']));
  expect(await finishedWrites('other')).toEqual(new Set());
  expect(locks.size).toBe(available ? 2 : 0);
  device.works = true;
  await finished.finish('3');
  expect(device.removed).toEqual(['1', '2', '3']);
  expect(await finishedWrites('mine')).toEqual(new Set());
  expect(locks.size).toBe(0);
});

it('leaves them alone once another tab has the outbox', async () => {
  useLocks(withLocks);
  const { device, finished } = open('mine');
  await finished.finish('1');
  finished.forget();
  await vi.advanceTimersByTimeAsync(0);
  expect(await finishedWrites('mine')).toEqual(new Set());
  device.remove.mockClear();
  await vi.advanceTimersByTimeAsync(600_000);
  expect(device.remove).not.toHaveBeenCalled();
});

it('takes one out at once, without a lock or a timer, on a device that works', async () => {
  const request = vi.fn();
  useLocks({ ...withLocks, request });
  const { device, finished } = open('mine');
  device.works = true;
  await finished.finish('1');
  expect(device.removed).toEqual(['1']);
  expect(request).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});
