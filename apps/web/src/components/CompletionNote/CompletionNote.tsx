import { type FormEvent, type RefObject, useRef, useState } from 'react';
import { ManagementSurface } from '@/components/ManagementSurface/ManagementSurface';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { editCompletion } from '@/lib/completions';

/** As long as a completion's note may be. */
const NOTE_MAX = 500;

/**
 * A short note on a completion just logged, offered after the tap so the tap itself asks for
 * nothing. `completionId` opens it; a completion undone meanwhile keeps no note.
 */
export function CompletionNote({
  completionId,
  onClose,
}: {
  completionId: string | null;
  onClose: () => void;
}) {
  const field = useRef<HTMLInputElement>(null);
  return (
    <ManagementSurface
      open={completionId !== null}
      title="Add a note"
      onClose={onClose}
      initialFocusRef={field}
    >
      {completionId && (
        <NoteForm key={completionId} id={completionId} field={field} onSaved={onClose} />
      )}
    </ManagementSurface>
  );
}

function NoteForm({
  id,
  field,
  onSaved,
}: {
  id: string;
  field: RefObject<HTMLInputElement | null>;
  onSaved: () => void;
}) {
  const [note, setNote] = useState('');

  function save(event: FormEvent) {
    event.preventDefault();
    const text = note.trim();
    if (text) editCompletion(id, { note: text });
    onSaved();
  }

  return (
    <form onSubmit={save} className="flex flex-col gap-3 pb-1">
      {/* biome-ignore lint/a11y/noLabelWithoutControl: the control is its child. */}
      <label className="flex flex-col gap-1 text-muted-foreground text-xs">
        Note
        <Input
          ref={field}
          value={note}
          maxLength={NOTE_MAX}
          enterKeyHint="done"
          placeholder="What was used, what to remember"
          onChange={(event) => setNote(event.target.value)}
        />
      </label>
      <Button type="submit" className="h-11">
        Save note
      </Button>
    </form>
  );
}
