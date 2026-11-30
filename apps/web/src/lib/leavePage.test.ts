import { beforeEach, expect, it, vi } from 'vitest';
import { DraftOpenError, prepareToLeavePage } from './leavePage';
import { holdUpdateReload } from './useUpdateReloadBlocked';

const stored = vi.hoisted(() => vi.fn());
vi.mock('./collections', () => ({ waitForPendingWritesStored: stored }));

beforeEach(() => stored.mockReset().mockResolvedValue(undefined));

it('waits for writes to be stored, and passes on that they were not', async () => {
  await prepareToLeavePage();
  expect(stored).toHaveBeenCalledOnce();
  stored.mockRejectedValueOnce(new Error('Still saving'));
  await expect(prepareToLeavePage()).rejects.toThrow('Still saving');
});

it('refuses while a draft is open', async () => {
  const release = holdUpdateReload();
  await expect(prepareToLeavePage()).rejects.toBeInstanceOf(DraftOpenError);
  expect(stored).not.toHaveBeenCalled();
  release();
  await expect(prepareToLeavePage()).resolves.toBeUndefined();
});
