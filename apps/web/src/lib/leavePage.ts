import { isUpdateReloadBlocked } from './useUpdateReloadBlocked';

/** Leaving would lose something its user has to let go of first. The message says what. */
export class StayError extends Error {}

/**
 * Before the page goes away (an update's reload, signing in again): refuses while a draft
 * outside the outbox is open, then waits for in-flight writes to reach durable storage.
 */
export async function prepareToLeavePage() {
  if (isUpdateReloadBlocked())
    throw new StayError('Finish or close what you are editing first, so its text is kept.');
  const { waitForPendingWritesStored } = await import('./collections');
  await waitForPendingWritesStored();
}
