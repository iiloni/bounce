import { z } from 'zod';

/** How far along Electric's log of a shape some rows are. The log is in the order of commits. */
export type LogPosition = { handle: string; offset: string };

export const RESUME_KEY = 'electric:resume';

/** What Electric's collection keeps to go on from, which is saved with the rows. */
export const resumeSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('resume'),
    handle: z.string(),
    offset: z.string(),
    requiresTagState: z.boolean().optional(),
  }),
  z.object({ kind: z.literal('reset') }),
]);

export function resumeState(metadata: readonly { key: string; value?: unknown }[] = []) {
  const state = metadata.find(({ key }) => key === RESUME_KEY);
  return resumeSchema.safeParse(state?.value).data;
}

/** The position a resume state names, or null when it names none. */
export function logPosition(state: unknown): LogPosition | null {
  const resume = resumeSchema.safeParse(state).data;
  return resume?.kind === 'resume' ? { handle: resume.handle, offset: resume.offset } : null;
}

/** Whether Electric's log offset `a` is past `b`. They look like `26800584_4` or `0_inf`. */
export function isPast(a: string, b: string) {
  const parts = (offset: string) => offset.split('_').map((n) => (n === 'inf' ? Infinity : +n));
  const [tx = 0, op = 0] = parts(a);
  const [otherTx = 0, otherOp = 0] = parts(b);
  return tx > otherTx || (tx === otherTx && op > otherOp);
}

type Metadata = {
  row: { whenHydrated?: () => Promise<void> };
  collection: { get: (key: string) => unknown; set: (key: string, value: unknown) => void };
};
type SyncParams = { commit: (...args: never[]) => true | Promise<void>; metadata?: Metadata };
type Synced = { id?: string; sync: { sync: (params: SyncParams) => unknown } };

/** How long a write waits for the device's database, which needs no connection. */
const START_MS = 5000;

/** What this page knows of one collection's stream. */
class Stream {
  /** The furthest it has read, or where the device's rows were when it began. */
  position: LogPosition | null = null;
  /** Settles when the device's rows are in the collection. */
  readonly hydrated: Promise<void>;
  private readonly started: Promise<void>;
  private setStarted = () => {};
  private waiting: Promise<void> | null = null;
  private setHydrated: (hydrated: Promise<void> | undefined) => void = () => {};
  private last: true | Promise<void> = true;
  private readonly listeners = new Set<() => void>();

  constructor() {
    this.started = new Promise((resolve) => {
      this.setStarted = resolve;
    });
    this.hydrated = new Promise((resolve, reject) => {
      this.setHydrated = (hydrated) => void Promise.resolve(hydrated).then(resolve, reject);
    });
    this.hydrated.catch(() => {});
  }

  /**
   * The position, once the device has said where its rows are. The outbox can be faster, and what
   * it sends then would not know its place. Null when that takes too
   * long, which only the first to ask waits for.
   */
  async positionNow() {
    this.waiting ??= Promise.race([
      this.started,
      new Promise<void>((resolve) => setTimeout(resolve, START_MS)),
    ]);
    await this.waiting;
    return this.position;
  }

  /** Settles once all that has streamed so far is on screen and its saving was tried. */
  async saved() {
    await this.last;
  }

  /** Calls back each time the stream has caught up, in the same task. */
  onCaughtUp(listener: () => void) {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  watch(params: SyncParams): SyncParams {
    const { metadata, commit } = params;
    this.position = logPosition(metadata?.collection.get(RESUME_KEY));
    this.setStarted();
    this.setHydrated(metadata?.row.whenHydrated?.());
    let advanced = false;
    return {
      ...params,
      ...(metadata && {
        metadata: {
          ...metadata,
          collection: {
            ...metadata.collection,
            set: (key, value) => {
              metadata.collection.set(key, value);
              const next = key === RESUME_KEY ? logPosition(value) : null;
              if (!next) return;
              this.position = next;
              advanced = true;
            },
          },
        },
      }),
      commit: (...args) => {
        const committed = commit(...args);
        this.last = committed;
        if (advanced) {
          advanced = false;
          // Electric's collection says which transactions these were right after it commits them.
          queueMicrotask(() => {
            for (const listener of [...this.listeners]) listener();
          });
        }
        return committed;
      },
    };
  }
}

/** Follows where each collection's stream is in its log. */
export class ShapeLogs {
  private readonly streams = new Map<string, Stream>();

  of(collectionId: string) {
    let stream = this.streams.get(collectionId);
    if (!stream) {
      stream = new Stream();
      this.streams.set(collectionId, stream);
    }
    return stream;
  }

  /** Adds this to an Electric collection's options, before they are made to persist. */
  follow<T extends object>(options: T): T {
    const { id, sync } = options as Synced;
    if (!id) return options;
    const stream = this.of(id);
    return {
      ...options,
      sync: { ...sync, sync: (params: SyncParams) => sync.sync(stream.watch(params)) },
    };
  }
}
