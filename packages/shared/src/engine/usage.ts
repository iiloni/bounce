import { z } from 'zod';
import type { CalendarDate } from './dates';
import type { CompletedTarget } from './windows';

/**
 * Uses (`docs/spec.md`, "Usage counter"). A use is a completion of kind `use`: an event like any
 * other, so two devices that each log one offline add two, Undo is a removal, and each has its
 * date, note and place in the history. Nothing but a usage tracker's count reads them: every
 * day-based measure, target and reminder goes by the other completions alone.
 */

/** `complete`: the tracker was done, which replaces a usage tracker. `use`: it was used once. */
export const completionKindSchema = z.enum(['complete', 'use']);
export type CompletionKind = z.infer<typeof completionKindSchema>;

/** Whether a completion is a use. Rows from before uses existed are completions. */
export const isUse = ({ kind }: { kind?: CompletionKind }) => kind === 'use';

/** The completions without the uses, which is all that anything but a usage count reads. */
export function withoutUses<T extends { kind?: CompletionKind }>(completions: Iterable<T>): T[] {
  return [...completions].filter((completion) => !isUse(completion));
}

/** A completion as the count reads it. The instant and id order those on one date. */
export interface UsageEntry extends CompletedTarget {
  kind?: CompletionKind;
  completedAt?: Date | string;
  id?: string;
}

const instant = (value: Date | string | undefined) =>
  value === undefined ? 0 : typeof value === 'string' ? Date.parse(value) : value.getTime();

/**
 * Earliest first, as completions are ordered: date, instant, then id. Where only the id would
 * tell a use from a replacement, as two entries with no time of day on one date, the replacement
 * comes first: undoing a removal gives an entry a new id, which must not move it across one.
 */
function compareEntries(a: UsageEntry, b: UsageEntry) {
  if (a.completedOn !== b.completedOn) return a.completedOn < b.completedOn ? -1 : 1;
  const instants = instant(a.completedAt) - instant(b.completedAt);
  if (instants !== 0) return instants;
  if (isUse(a) !== isUse(b)) return isUse(a) ? 1 : -1;
  const idA = a.id ?? '';
  const idB = b.id ?? '';
  return idA === idB ? 0 : idA < idB ? -1 : 1;
}

export interface UsageCount {
  /** Uses after the latest replacement, or all of them while it was never replaced. */
  uses: number;
  /** The latest replacement's date. */
  replacedOn: CalendarDate | null;
  /** The latest use's date, counted or not. */
  lastUsedOn: CalendarDate | null;
}

/** How much a usage tracker has been used since it was last replaced. */
export function usageCount(entries: Iterable<UsageEntry>): UsageCount {
  const sorted = [...entries].sort(compareEntries);
  let uses = 0;
  let replacedOn: CalendarDate | null = null;
  let lastUsedOn: CalendarDate | null = null;
  for (const entry of sorted) {
    if (isUse(entry)) {
      uses += 1;
      lastUsedOn = entry.completedOn;
    } else {
      uses = 0;
      replacedOn = entry.completedOn;
    }
  }
  return { uses, replacedOn, lastUsedOn };
}
