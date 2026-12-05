import type { Tracker } from '@bounce/shared';
import { NotebookPen } from 'lucide-react';
import { type KeyboardEvent, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { uuidv7 } from 'uuidv7';
import { DescriptionPreview } from '@/components/DescriptionEditor/DescriptionPreview';
import type { EditorControls } from '@/components/DescriptionEditor/editorControls';
import { LazyDescriptionEditor } from '@/components/DescriptionEditor/LazyDescriptionEditor';
import { FormattingBar } from '@/components/FormattingBar/FormattingBar';
import { VIEW_CARD, VIEW_HEADING } from '@/components/TrackerDetail/viewSection';
import { Button } from '@/components/ui/button';
import { trackersCollection } from '@/lib/collections';
import { haptics } from '@/lib/haptics';
import { type NoteDraft, readNoteDraft, storeNoteDraft, useNoteDraft } from '@/lib/noteDrafts';
import { hasNotes, type NoteBlock, notesBlocks, sameNotes } from '@/lib/notes';
import { saveNotes } from '@/lib/trackers';
import { cn } from '@/lib/utils';

type Session = { key: string; document: NoteBlock[]; base: unknown };

const sessionFrom = (notes: unknown): Session => ({
  key: uuidv7(),
  document: notesBlocks(notes),
  base: notes,
});

/**
 * Saves what the tracker's draft holds, or what could not be stored, and forgets the draft.
 * False when it could not be saved: the draft stays for the next try.
 */
function commit(trackerId: string, unstored: NoteDraft | null) {
  const draft = unstored ?? readNoteDraft(trackerId);
  if (!draft) return true;
  try {
    if (trackersCollection.get(trackerId)) saveNotes(trackerId, draft.document);
    storeNoteDraft(trackerId, null);
    return true;
  } catch {
    return false;
  }
}

/**
 * A tracker's reference notes: drawn as a preview, and edited in BlockNote, whose chunk loads only
 * once editing starts. Every change is a draft on the device until Done or leaving the tracker
 * saves it (`lib/noteDrafts.ts`); a draft left by a reload or a closed app opens again here.
 */
export function TrackerNotes({ tracker }: { tracker: Tracker }) {
  const draft = useNoteDraft(tracker.id);
  const [editing, setEditing] = useState(() => readNoteDraft(tracker.id) !== null);
  const [session, setSession] = useState<Session>(() => {
    const kept = readNoteDraft(tracker.id);
    return kept
      ? { key: kept.editorKey, document: notesBlocks(kept.document), base: kept.base }
      : sessionFrom(tracker.notes);
  });
  const [controls, setControls] = useState<EditorControls | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** A draft the device would not store, saved as it closes all the same. */
  const unstored = useRef<NoteDraft | null>(null);
  const editable = tracker.deletedAt === null;
  const current = unstored.current ?? draft;
  const changedElsewhere = editing && current !== null && !sameNotes(current.base, tracker.notes);

  // Leaving the tracker saves what was typed, as Throw's descriptions do. A tick later, so that
  // React remounting it in development does not save a draft it has just restored.
  const trackerId = tracker.id;
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      setTimeout(() => {
        if (mounted.current) return;
        if (!commit(trackerId, unstored.current)) {
          toast.error('Could not save the notes. They are kept on this device.');
        }
        unstored.current = null;
      });
    };
  }, [trackerId]);

  function start() {
    haptics.selection();
    setSession(sessionFrom(tracker.notes));
    setError(null);
    setEditing(true);
  }

  function finish() {
    if (!commit(tracker.id, unstored.current)) {
      setError('Could not save the notes. They are kept on this device; try again.');
      return;
    }
    unstored.current = null;
    haptics.selection();
    setError(null);
    setEditing(false);
  }

  function takeLatest() {
    storeNoteDraft(tracker.id, null);
    unstored.current = null;
    setSession(sessionFrom(tracker.notes));
  }

  function change(document: Record<string, unknown>[]) {
    const next: NoteDraft = {
      document,
      base: readNoteDraft(tracker.id)?.base ?? session.base,
      editorKey: session.key,
    };
    try {
      storeNoteDraft(tracker.id, next);
      unstored.current = null;
      setError(null);
    } catch {
      unstored.current = next;
      setError('This device could not keep a draft. Press Done before leaving the tracker.');
    }
  }

  // Escape leaves the editor, or first its slash menu, and never the tracker's view, which hears
  // it on the document unless it is prevented there; and ProseMirror ignores a prevented key,
  // so the menu is closed here (`keyDown`).
  const section = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!editing) return;
    const keep = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape' && section.current?.contains(event.target as Node)) {
        event.preventDefault();
      }
    };
    window.addEventListener('keydown', keep, { capture: true });
    return () => window.removeEventListener('keydown', keep, { capture: true });
  }, [editing]);

  function keyDown(event: KeyboardEvent) {
    if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
    event.stopPropagation();
    if (!controls?.dismissMenu()) finish();
  }

  const blocks = notesBlocks(tracker.notes);
  const shown = hasNotes(tracker.notes);

  if (!editing) {
    if (!shown) {
      return editable ? (
        <section aria-labelledby={`notes-${tracker.id}`} className={cn(VIEW_CARD, 'flex flex-col')}>
          <h2 id={`notes-${tracker.id}`} className={cn(VIEW_HEADING, 'flex min-h-11 items-center')}>
            Notes
          </h2>
          <button
            type="button"
            aria-label="Add notes"
            aria-describedby={`notes-hint-${tracker.id}`}
            onClick={start}
            className="-mx-2 flex min-h-11 w-[calc(100%+1rem)] items-center gap-3 rounded-xl px-2 py-2 text-left text-muted-foreground text-sm outline-none transition-colors hover:bg-foreground/[0.04] focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            <NotebookPen className="size-5 shrink-0" aria-hidden />
            <span className="flex flex-col">
              <span className="font-medium text-foreground">Add notes</span>
              <span id={`notes-hint-${tracker.id}`} className="text-xs">
                How it is done, what it takes, where things are.
              </span>
            </span>
          </button>
        </section>
      ) : null;
    }
    return (
      <section
        aria-labelledby={`notes-${tracker.id}`}
        className={cn(VIEW_CARD, 'flex flex-col gap-1')}
      >
        <div className="flex min-h-11 items-center justify-between gap-2">
          <h2 id={`notes-${tracker.id}`} className={VIEW_HEADING}>
            Notes
          </h2>
          {editable && (
            <Button key="edit" variant="ghost" className="-mr-2" onClick={start}>
              Edit notes
            </Button>
          )}
        </div>
        <div className="pb-1">
          <DescriptionPreview blocks={blocks} />
        </div>
      </section>
    );
  }

  return (
    <section
      ref={section}
      aria-labelledby={`notes-${tracker.id}`}
      className={cn(VIEW_CARD, 'flex flex-col gap-2')}
      onKeyDown={keyDown}
    >
      <div className="flex min-h-11 items-center justify-between gap-2">
        <h2 id={`notes-${tracker.id}`} className={VIEW_HEADING}>
          Notes
        </h2>
        {/* Its own button, not Edit notes relabelled: a key pressed before the editor takes the
            focus would otherwise land on Done and close the editor straight away. */}
        <Button key="done" onClick={finish}>
          Done
        </Button>
      </div>
      {changedElsewhere && (
        <div
          role="status"
          className="flex flex-wrap items-center gap-x-2 rounded-xl bg-foreground/[0.05] pl-3 text-sm"
        >
          <p className="min-w-0 flex-1 py-2">
            These notes changed on another device. Done keeps yours.
          </p>
          <Button variant="ghost" onClick={takeLatest}>
            Use theirs
          </Button>
        </div>
      )}
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      <FormattingBar controls={controls} />
      <div className="rounded-2xl border border-border bg-background/60 px-4 py-3 focus-within:border-ring">
        <LazyDescriptionEditor
          key={session.key}
          initialContent={session.document}
          onChange={change}
          onControls={setControls}
          autoFocus={draft === null}
        />
      </div>
    </section>
  );
}
