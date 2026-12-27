/** The wait before the device is asked again to take out what is left, which doubles up to the longest. */
const FIRST_WAIT_MS = 1000;
const LONGEST_WAIT_MS = 60_000;

const lockPrefix = (outbox: string) => `${outbox}:finished:`;
/** What is left of this page's own, by outbox, for a browser without Web Locks. */
const ownLeft = new Map<string, ReadonlyMap<string, unknown>>();

async function heldLocks() {
  try {
    return (await navigator.locks.query()).held ?? [];
  } catch {
    // A browser without them, or an address that is not secure.
    return [];
  }
}

/**
 * The writes in an outbox that its page is done with, but could not take out. They are not unsent,
 * unless that page closes: the next one cannot tell, and sends them again.
 */
export async function finishedWrites(outbox: string): Promise<ReadonlySet<string>> {
  const prefix = lockPrefix(outbox);
  const told = (await heldLocks()).flatMap(({ name }) =>
    name?.startsWith(prefix) ? [name.slice(prefix.length)] : [],
  );
  return new Set([...told, ...(ownLeft.get(outbox)?.keys() ?? [])]);
}

interface Device {
  /** Takes a write out of the outbox. */
  remove: (id: string) => Promise<void>;
  /** Stores queued writes as they are now. Not those that have left the queue. */
  store: (ids: ReadonlySet<string>) => Promise<void>;
  /** Whether a sign-out has deleted the outbox. */
  isDeleted: () => boolean;
  /** Settles once the account is not signing out, nor being counted for that. */
  untilStays: () => Promise<void>;
}

/**
 * Takes the writes that are done out of the outbox, each only after those before it. A device whose
 * storage fails may keep one, which the next page then sends again. Were a newer one to leave before
 * it, the older would undo that on the server. While both stay, they are sent in order, and the newer
 * one stands. So whatever changes or takes out a queued write asks `clear` first.
 *
 * What is left is tried again with each later write, and by a timer. So is storing a queued write that
 * has changed: its older version can have what the server took of it, or show what was undone.
 */
export class FinishedWrites {
  /** In the order they were done. Each with what tells the other tabs that it is gone, once told. */
  private readonly left = new Map<string, (() => void) | null>();
  /** Queued writes that the device has an older version of. */
  private readonly outdated = new Set<string>();
  private last: Promise<unknown> = Promise.resolve();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private wait = FIRST_WAIT_MS;
  private inTrouble = false;

  constructor(
    private readonly outbox: string,
    private readonly device: Device,
  ) {
    ownLeft.set(outbox, this.left);
  }

  /** Takes a write out that is done. One that the device keeps is tried again later. */
  async finish(id: string) {
    this.outdated.delete(id);
    if (!this.left.has(id)) this.left.set(id, null);
    await this.clear();
  }

  /** Has `remove` take writes out that are not done. Rejects, and leaves them, if it cannot. */
  takeOut(ids: readonly string[], remove: () => Promise<void>): Promise<void> {
    const taken = this.last.then(async () => {
      if (!(await this.removeLeft())) throw new Error('An older change is still in the outbox.');
      await remove();
      for (const id of ids) this.outdated.delete(id);
    });
    this.last = taken.catch(() => {});
    return taken;
  }

  /** Stores queued writes as they are now, or later if the device cannot. */
  async store(ids: Iterable<string>) {
    for (const id of ids) this.outdated.add(id);
    await this.clear();
  }

  /** Notes that a queued write could not be stored, to do so later. */
  storeLater(id: string) {
    this.outdated.add(id);
    this.tryLater();
  }

  /** Tries to take out what is left. Whether nothing is, so that newer writes may change. */
  clear(): Promise<boolean> {
    const cleared = this.last.then(() => this.removeLeft());
    this.last = cleared;
    return cleared;
  }

  /** Leaves them to another tab, which has the outbox now and has read them from it, or to nobody. */
  forget() {
    for (const release of this.left.values()) release?.();
    this.left.clear();
    this.outdated.clear();
    this.stop();
  }

  /** Says once that the device cannot store something, until it can again. */
  noteTrouble(problem: string, error: unknown) {
    if (!this.inTrouble) console.warn(problem, error);
    this.inTrouble = true;
  }

  noteStored(id: string) {
    this.outdated.delete(id);
    this.inTrouble = false;
  }

  isDeleted() {
    return this.device.isDeleted();
  }

  private async removeLeft() {
    for (const id of this.left.keys()) {
      try {
        await this.device.remove(id);
      } catch (error) {
        if (this.isDeleted()) break;
        this.noteTrouble('The device could not remove a change that is done.', error);
        this.tellTabs();
        this.tryLater();
        return false;
      }
      this.left.get(id)?.();
      this.left.delete(id);
      this.inTrouble = false;
    }
    if (this.isDeleted()) this.forget();
    await this.storeOutdated();
    if (this.left.size === 0 && this.outdated.size === 0) this.stop();
    return true;
  }

  private async storeOutdated() {
    if (this.outdated.size === 0) return;
    const ids = new Set(this.outdated);
    try {
      await this.device.store(ids);
      for (const id of ids) this.noteStored(id);
    } catch (error) {
      this.noteTrouble('The device could not store a change that waits.', error);
      this.tryLater();
    }
  }

  /** By a Web Lock for each, which the browser lets go of with this page. */
  private tellTabs() {
    for (const [id, told] of this.left) {
      if (told) continue;
      const over = new Promise<void>((resolve) => this.left.set(id, resolve));
      navigator.locks?.request(`${lockPrefix(this.outbox)}${id}`, () => over).catch(() => {});
    }
  }

  private tryLater() {
    if (this.timer !== undefined) return;
    const timer = setTimeout(async () => {
      await this.device.untilStays();
      // What it was for may be over, and another have begun.
      if (this.timer !== timer) return;
      this.timer = undefined;
      await this.clear();
    }, this.wait);
    this.timer = timer;
    this.wait = Math.min(this.wait * 2, LONGEST_WAIT_MS);
  }

  private stop() {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.wait = FIRST_WAIT_MS;
  }
}
