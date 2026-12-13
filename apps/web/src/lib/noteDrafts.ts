import { useSyncExternalStore } from 'react';
import { z } from 'zod';
import { getSignedInUser } from './auth';

/**
 * Notes being edited, kept on the device per account and tracker from the first keystroke until
 * they are saved (Throw's description drafts, without its versions: notes are one field, and the
 * last write wins, ADR 0004). A reload, a closed app or a crash leaves the draft here, and the
 * tracker's detail opens with it again.
 */

const draftSchema = z.object({
  document: z.array(z.record(z.string(), z.unknown())),
  /** The notes as they were when editing began, to tell whether another device changed them. */
  base: z.unknown(),
  /** The editor this draft was typed in, so it keeps its caret while the draft is stored. */
  editorKey: z.string(),
});
export type NoteDraft = z.infer<typeof draftSchema>;

const PREFIX = 'bounce-notes-draft:';
const owned = (userId: string) => `${PREFIX}${userId}:`;
const listeners = new Set<() => void>();

/** The page's account's (`lib/auth.ts`): a page belongs to one for its whole life. */
function key(trackerId: string) {
  const userId = getSignedInUser()?.id;
  if (!userId) throw new Error('No account is signed in.');
  return `${owned(userId)}${trackerId}`;
}

function notify() {
  for (const listener of listeners) listener();
}

/** Forgets an account's drafts on this device, as it signs out (`lib/localData.ts`). */
export function clearNoteDrafts(userId: string) {
  for (const name of Object.keys(localStorage)) {
    if (name.startsWith(owned(userId))) localStorage.removeItem(name);
  }
  notify();
}

export function readNoteDraft(trackerId: string): NoteDraft | null {
  try {
    const parsed = draftSchema.safeParse(
      JSON.parse(localStorage.getItem(key(trackerId)) ?? 'null'),
    );
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Stores the draft, or forgets it. Throws when the device will not store it. */
export function storeNoteDraft(trackerId: string, draft: NoteDraft | null) {
  if (draft) localStorage.setItem(key(trackerId), JSON.stringify(draft));
  else localStorage.removeItem(key(trackerId));
  notify();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

function snapshot(trackerId: string) {
  try {
    return localStorage.getItem(key(trackerId));
  } catch {
    return null;
  }
}

/** The tracker's draft, following edits in this tab and in others. */
export function useNoteDraft(trackerId: string) {
  // The raw string is a stable snapshot; parsing in it would render forever.
  const raw = useSyncExternalStore(subscribe, () => snapshot(trackerId));
  return raw === null ? null : readNoteDraft(trackerId);
}
