import {
  type Completion,
  dateInZone,
  FIRST_CALENDAR_DATE,
  orderCompletions,
  type Tracker,
  type TrackerSchedule,
  trackerState,
} from '@bounce/shared';
import { Check, RotateCcw, Trash2, X } from 'lucide-react';
import { type FormEvent, type ReactNode, useEffect, useState } from 'react';
import { IconButton } from '@/components/IconButton/IconButton';
import { SettingsSection } from '@/components/SettingsSection/SettingsSection';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useCompletions, useTrackers } from '@/lib/collections';
import { complete, type Removal, removeCompletion, restoreCompletion } from '@/lib/completions';
import { useAwaitingSync } from '@/lib/syncStatus';
import { createTracker, deleteTracker, restoreTracker } from '@/lib/trackers';
import { holdUpdateReload } from '@/lib/useUpdateReloadBlocked';

const WEEKDAYS = [
  'Sundays',
  'Mondays',
  'Tuesdays',
  'Wednesdays',
  'Thursdays',
  'Fridays',
  'Saturdays',
];

const none: Completion[] = [];

/** A stand-in that shows trackers and completions syncing, until Pulse replaces it. */
export function TrackerList({ zone }: { zone: string }) {
  const { trackers, isLoading } = useTrackers();
  const { byTracker } = useCompletions();
  const awaiting = useAwaitingSync(isLoading, trackers.length);
  const today = dateInZone(new Date(), zone);
  const deleted = trackers.filter(({ deletedAt }) => deletedAt !== null);
  return (
    <>
      <SettingsSection title="Trackers">
        {awaiting && (
          <p role="status" className="p-4 text-muted-foreground">
            Loading trackers…
          </p>
        )}
        {trackers
          .filter(({ deletedAt }) => deletedAt === null)
          .map((tracker) => (
            <TrackerRow
              key={tracker.id}
              tracker={tracker}
              completions={byTracker.get(tracker.id) ?? none}
              today={today}
            />
          ))}
        <NewTrackerForm today={today} />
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
          <h3 className="break-words">{tracker.name}</h3>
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

function NewTrackerForm({ today }: { today: string }) {
  const [name, setName] = useState('');
  const [repeat, setRepeat] = useState('days');
  const [days, setDays] = useState('14');
  const [lastDone, setLastDone] = useState('');
  const unsaved = name.trim() !== '';
  useEffect(() => (unsaved ? holdUpdateReload() : undefined), [unsaved]);

  function create(event: FormEvent) {
    event.preventDefault();
    if (!name.trim()) return;
    const schedule: TrackerSchedule =
      repeat === 'days'
        ? { scheduleType: 'relative', schedule: { every: Number(days), unit: 'day' } }
        : {
            scheduleType: 'fixed_calendar',
            schedule: {
              frequency: 'weekly',
              interval: 1,
              anchor: today,
              startsOn: today,
              earlyDays: null,
              lateDays: null,
              weekdays: [Number(repeat)],
            },
          };
    createTracker({ ...schedule, name }, lastDone || null);
    setName('');
    setLastDone('');
  }

  return (
    <form onSubmit={create} className="flex flex-col gap-2 p-2">
      <Input
        value={name}
        maxLength={200}
        placeholder="New tracker"
        aria-label="New tracker"
        onChange={(event) => setName(event.target.value)}
      />
      <div className="flex gap-2">
        <Field label="Due">
          <select
            value={repeat}
            className="h-11 w-full rounded-md border border-input bg-background px-2"
            onChange={(event) => setRepeat(event.target.value)}
          >
            <option value="days">Days after it is done</option>
            {WEEKDAYS.map((weekday, index) => (
              <option key={weekday} value={index}>
                {weekday}
              </option>
            ))}
          </select>
        </Field>
        {repeat === 'days' && (
          <Field label="Days">
            <Input
              type="number"
              required
              min={1}
              max={999}
              value={days}
              onChange={(event) => setDays(event.target.value)}
            />
          </Field>
        )}
      </div>
      <Field label="Last done (optional)">
        <Input
          type="date"
          min={FIRST_CALENDAR_DATE}
          max={today}
          value={lastDone}
          onChange={(event) => setLastDone(event.target.value)}
        />
      </Field>
      <Button type="submit" variant="outline">
        Create tracker
      </Button>
    </form>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: the control is its child.
    <label className="flex min-w-0 flex-1 flex-col gap-1 text-muted-foreground text-xs">
      {label}
      {children}
    </label>
  );
}
