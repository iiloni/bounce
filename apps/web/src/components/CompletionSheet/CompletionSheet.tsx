import { addDays, type CalendarDate, type CompletionKind, timeOfDaySchema } from '@bounce/shared';
import { Clock, Trash2, X } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { ChoiceGroup } from '@/components/ChoiceGroup/ChoiceGroup';
import { DatePicker } from '@/components/DatePicker/DatePicker';
import { ManagementSurface } from '@/components/ManagementSurface/ManagementSurface';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { completionsCollection, trackersCollection } from '@/lib/collections';
import {
  complete,
  completionTime,
  doneOn,
  editCompletion,
  type Removal,
  removeCompletion,
} from '@/lib/completions';
import { haptics } from '@/lib/haptics';
import { useToday } from '@/lib/useToday';

/** As long as a completion's note may be. */
const NOTE_MAX = 500;

/** What the sheet is for: logging a tracker on a past date, or correcting one completion. */
export type CompletionRequest =
  | { kind: 'log'; trackerId: string; trackerName: string }
  | { kind: 'edit'; completionId: string };

export interface CompletionSheetProps {
  request: CompletionRequest | null;
  onClose: () => void;
  /** A completion was logged, with its id and date, to offer Undo. */
  onLogged?: (completionId: string, on: CalendarDate) => void;
  /** A completion was removed, with what restores it. */
  onRemoved?: (removal: Removal) => void;
}

/**
 * Log past date and a completion's correction, in one sheet: a date, a time of day if it is
 * known, and a note. A usage tracker's past date is a use or a Bounce, which starts its count
 * again; an entry's kind is fixed once logged. Everything is written at once, offline too, and the tracker's next date and
 * its place on Pulse follow from it.
 */
export function CompletionSheet({ request, onClose, onLogged, onRemoved }: CompletionSheetProps) {
  const title = request?.kind === 'edit' ? 'Edit entry' : 'Log past date';
  const key = request && (request.kind === 'edit' ? request.completionId : request.trackerId);
  return (
    <ManagementSurface open={request !== null} title={title} onClose={onClose}>
      {request && (
        <CompletionForm
          key={key}
          request={request}
          onClose={onClose}
          onLogged={onLogged}
          onRemoved={onRemoved}
        />
      )}
    </ManagementSurface>
  );
}

/** The sheet's form, which a tracker's view also shows in its dock. */
export function CompletionForm({
  request,
  onClose,
  onLogged,
  onRemoved,
}: CompletionSheetProps & { request: CompletionRequest }) {
  const today = useToday();
  const [initial] = useState(() => {
    if (request.kind === 'log') {
      return { on: addDays(today, -1), time: null as string | null, note: '' };
    }
    const row = completionsCollection.get(request.completionId);
    return row ? { on: row.completedOn, time: completionTime(row), note: row.note ?? '' } : null;
  });
  const [on, setOn] = useState(initial?.on ?? today);
  const [time, setTime] = useState<string | null>(initial?.time ?? null);
  const [note, setNote] = useState(initial?.note ?? '');
  const counted =
    request.kind === 'log' && trackersCollection.get(request.trackerId)?.scheduleType === 'usage';
  const [kind, setKind] = useState<CompletionKind>(counted ? 'use' : 'complete');

  // Removed meanwhile, here or on another device.
  if (!initial) {
    return <p className="pb-1 text-muted-foreground text-sm">This entry is no longer there.</p>;
  }

  const knownTime = time !== null && timeOfDaySchema.safeParse(time).success ? time : null;

  function save(event: FormEvent) {
    event.preventDefault();
    const text = note.trim() || null;
    if (request.kind === 'log') {
      const id = complete(
        request.trackerId,
        doneOn(on, knownTime),
        text,
        counted ? kind : 'complete',
      );
      if (id !== null) {
        haptics.success();
        onLogged?.(id, on);
      }
    } else if (initial) {
      const moved = on !== initial.on || knownTime !== initial.time;
      const renoted = text !== (initial.note.trim() || null);
      if (moved || renoted) {
        haptics.success();
        editCompletion(request.completionId, {
          ...(moved && { done: doneOn(on, knownTime) }),
          ...(renoted && { note: text }),
        });
      }
    }
    onClose();
  }

  function remove() {
    if (request.kind !== 'edit') return;
    haptics.warning();
    const removal = removeCompletion(request.completionId);
    if (removal) onRemoved?.(removal);
    onClose();
  }

  return (
    <form onSubmit={save} className="flex flex-col gap-4 pb-1">
      {request.kind === 'log' && !counted && (
        <p className="text-muted-foreground text-sm">When was {request.trackerName} done?</p>
      )}
      {counted && (
        <ChoiceGroup<CompletionKind>
          legend={`What happened to ${request.trackerName}?`}
          name="kind"
          value={kind}
          onChange={setKind}
          options={[
            { value: 'use', label: 'Used once' },
            { value: 'complete', label: 'Bounced', name: 'Bounced, starting the count again' },
          ]}
        />
      )}
      <DatePicker value={on} max={today} today={today} onChange={setOn} />

      {time === null ? (
        <Button
          type="button"
          variant="ghost"
          className="h-11 self-start"
          onClick={() => {
            haptics.selection();
            setTime('12:00');
          }}
        >
          <Clock aria-hidden />
          Add time of day
        </Button>
      ) : (
        <div className="flex items-end gap-2">
          {/* biome-ignore lint/a11y/noLabelWithoutControl: the control is its child. */}
          <label className="flex flex-1 flex-col gap-1 text-muted-foreground text-xs">
            Time of day
            <Input
              type="time"
              value={time}
              className="text-foreground"
              onChange={(event) => setTime(event.target.value)}
            />
          </label>
          <Button
            type="button"
            variant="ghost"
            className="size-11"
            aria-label="Remove the time"
            onClick={() => {
              haptics.selection();
              setTime(null);
            }}
          >
            <X aria-hidden />
          </Button>
        </div>
      )}

      {/* biome-ignore lint/a11y/noLabelWithoutControl: the control is its child. */}
      <label className="flex flex-col gap-1 text-muted-foreground text-xs">
        Note
        <Input
          value={note}
          maxLength={NOTE_MAX}
          enterKeyHint="done"
          placeholder="Optional"
          className="text-foreground"
          onChange={(event) => setNote(event.target.value)}
        />
      </label>

      <Button type="submit" className="h-11">
        {request.kind === 'log' ? 'Log it' : 'Save'}
      </Button>
      {request.kind === 'edit' && (
        <Button type="button" variant="ghost" className="h-11 text-destructive" onClick={remove}>
          <Trash2 aria-hidden />
          Remove entry
        </Button>
      )}
    </form>
  );
}
