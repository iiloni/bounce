import type { Tracker } from '@bounce/shared';
import { useLayoutEffect, useRef, useState } from 'react';
import { haptics } from '@/lib/haptics';
import { editTracker } from '@/lib/trackers';

/** As long as a tracker's name may be (`fieldsOf`). */
const NAME_MAX = 200;

const heading = 'font-display font-semibold text-3xl leading-tight tracking-[-0.015em]';

/**
 * The tracker's name, at the top of its view, changed where it stands: typing changes it, and
 * leaving the field or Enter saves it. Escape puts it back. A deleted tracker's is only read.
 */
export function TrackerTitle({ tracker }: { tracker: Tracker }) {
  const [draft, setDraft] = useState(tracker.name);
  const [editing, setEditing] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  /** Escape put the name back: leaving the field saves nothing. */
  const reverting = useRef(false);

  // A rename on another device shows, unless this one is being typed.
  if (!editing && draft !== tracker.name) setDraft(tracker.name);

  // A name longer than a line wraps, as a heading would.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the height follows the text
  useLayoutEffect(() => {
    const element = field.current;
    if (!element) return;
    element.style.height = 'auto';
    element.style.height = `${element.scrollHeight}px`;
  }, [draft]);

  if (tracker.deletedAt !== null) return <h1 className={heading}>{tracker.name}</h1>;

  function commit() {
    setEditing(false);
    if (reverting.current) {
      reverting.current = false;
      return;
    }
    const name = draft.trim();
    if (!name || name === tracker.name) {
      setDraft(tracker.name);
      return;
    }
    haptics.selection();
    editTracker(tracker.id, { changes: { name } });
    setDraft(name);
  }

  return (
    <textarea
      ref={field}
      aria-label="Name"
      rows={1}
      value={draft}
      maxLength={NAME_MAX}
      enterKeyHint="done"
      spellCheck={false}
      className={`${heading} -mx-2 w-[calc(100%+1rem)] resize-none overflow-hidden rounded-xl bg-transparent px-2 py-1 outline-none transition-colors hover:bg-foreground/[0.04] focus-visible:bg-foreground/[0.05] focus-visible:ring-2 focus-visible:ring-ring/50`}
      onFocus={() => setEditing(true)}
      onChange={(event) => setDraft(event.target.value.replace(/\s*\n\s*/g, ' '))}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'Enter') {
          event.preventDefault();
          event.currentTarget.blur();
        } else if (event.key === 'Escape') {
          // Puts a changed name back and leaves the tracker open; with nothing to put back,
          // Escape closes the tracker as it would anywhere else in it.
          if (draft !== tracker.name) event.preventDefault();
          reverting.current = true;
          setDraft(tracker.name);
          event.currentTarget.blur();
        }
      }}
    />
  );
}
