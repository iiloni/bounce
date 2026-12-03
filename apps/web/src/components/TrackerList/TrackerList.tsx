import {
  type Completion,
  dateInZone,
  orderCompletions,
  type Tracker,
  trackerState,
} from '@bounce/shared';
import { Check, RotateCcw, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { IconButton } from '@/components/IconButton/IconButton';
import { SettingsSection } from '@/components/SettingsSection/SettingsSection';
import { openTrackerDetail } from '@/components/TrackerDetail/TrackerDetail';
import { Button } from '@/components/ui/button';
import { useCompletions, useTrackers } from '@/lib/collections';
import { complete, type Removal, removeCompletion, restoreCompletion } from '@/lib/completions';
import { useAwaitingSync } from '@/lib/syncStatus';
import { deleteTracker, restoreTracker } from '@/lib/trackers';

const none: Completion[] = [];

/** A stand-in that shows trackers and completions syncing, until the catalog replaces it. */
export function TrackerList({ zone }: { zone: string }) {
  const { trackers, isLoading } = useTrackers();
  const { byTracker } = useCompletions();
  const awaiting = useAwaitingSync(isLoading, trackers.length);
  const today = dateInZone(new Date(), zone);
  const active = trackers.filter(({ deletedAt }) => deletedAt === null);
  const deleted = trackers.filter(({ deletedAt }) => deletedAt !== null);
  return (
    <>
      <SettingsSection title="Trackers">
        {awaiting && (
          <p role="status" className="p-4 text-muted-foreground">
            Loading trackers…
          </p>
        )}
        {!awaiting && active.length === 0 && (
          <p className="p-4 text-muted-foreground">No trackers yet.</p>
        )}
        {active.map((tracker) => (
          <TrackerRow
            key={tracker.id}
            tracker={tracker}
            completions={byTracker.get(tracker.id) ?? none}
            today={today}
          />
        ))}
      </SettingsSection>
      {deleted.length > 0 && (
        <SettingsSection title="Deleted trackers">
          {deleted.map(({ id, name }) => (
            <div key={id} className="flex min-h-14 items-center gap-1 py-1 pr-2 pl-4">
              <p className="min-w-0 flex-1 break-words">{name}</p>
              <IconButton
                label={`Restore ${name}`}
                className="size-11"
                onClick={() => restoreTracker(id)}
              >
                <RotateCcw className="size-4" aria-hidden />
              </IconButton>
            </div>
          ))}
        </SettingsSection>
      )}
    </>
  );
}

/** What the last tap on a row did, which can be undone until the next one. */
type Last = { did: 'completed'; id: string } | { did: 'removed'; removal: Removal };

interface RowProps {
  tracker: Tracker;
  completions: Completion[];
  today: string;
}

function TrackerRow({ tracker, completions, today }: RowProps) {
  const [last, setLast] = useState<Last | null>(null);
  const { status, dueOn, missedOn } = trackerState(tracker, completions, today);
  const history = orderCompletions(
    completions.map((row) => ({ ...row, completedAt: new Date(row.completedAt) })),
  ).reverse();

  function tap() {
    const id = complete(tracker.id);
    setLast(id === null ? null : { did: 'completed', id });
  }
  function remove(id: string) {
    const removal = removeCompletion(id);
    setLast(removal && { did: 'removed', removal });
  }
  function undo() {
    if (last?.did === 'completed') removeCompletion(last.id);
    if (last?.did === 'removed') restoreCompletion(last.removal);
    setLast(null);
  }

  return (
    <article aria-label={tracker.name} className="flex flex-col py-1 pr-2 pl-4">
      <div className="flex min-h-12 items-center gap-1">
        <div className="min-w-0 flex-1">
          <h3 className="break-words">
            <button
              type="button"
              className="min-h-11 text-left underline-offset-4 hover:underline"
              onClick={() => openTrackerDetail(tracker.id)}
            >
              {tracker.name}
            </button>
          </h3>
          <p className="text-muted-foreground text-sm">
            {[status, dueOn && `due ${dueOn}`, missedOn && `missed ${missedOn}`]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>
        <IconButton label={`Complete ${tracker.name}`} className="size-11" onClick={tap}>
          <Check className="size-4" aria-hidden />
        </IconButton>
        <IconButton
          label={`Delete ${tracker.name}`}
          className="size-11"
          onClick={() => deleteTracker(tracker.id)}
        >
          <Trash2 className="size-4" aria-hidden />
        </IconButton>
      </div>
      {last && (
        <div className="flex items-center gap-2 text-sm">
          <p className="min-w-0 flex-1">
            {last.did === 'completed' ? 'Completed.' : 'Completion removed.'}
          </p>
          <Button variant="ghost" onClick={undo}>
            {last.did === 'completed' ? 'Undo' : 'Undo removal'}
          </Button>
        </div>
      )}
      {history.length > 0 && (
        <details>
          <summary className="flex min-h-11 cursor-pointer items-center text-muted-foreground text-sm">
            History ({history.length})
          </summary>
          <ul>
            {history.map(({ completion, duplicate }) => (
              <li key={completion.id} className="flex items-center gap-1 text-sm">
                <p className="min-w-0 flex-1">
                  {[
                    completion.completedOn,
                    completion.dueOn && `for ${completion.dueOn}`,
                    completion.outsideWindow && 'outside its window',
                    completion.initial && 'Last Done',
                    duplicate && 'again that day',
                  ]
                    .filter(Boolean)
                    .join(', ')}
                </p>
                <IconButton
                  label={`Remove the completion of ${completion.completedOn}`}
                  className="size-11"
                  onClick={() => remove(completion.id)}
                >
                  <X className="size-4" aria-hidden />
                </IconButton>
              </li>
            ))}
          </ul>
        </details>
      )}
    </article>
  );
}
