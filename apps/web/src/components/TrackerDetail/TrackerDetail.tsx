import { type Completion, completionOutcome, type Tracker, trackerState } from '@bounce/shared';
import { useNavigate } from '@tanstack/react-router';
import { CalendarDays, RotateCcw, Trash2, Undo2 } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { CategoryMark } from '@/components/CategoryPicker/CategoryPicker';
import { CompletionHistory } from '@/components/CompletionHistory/CompletionHistory';
import {
  type CompletionRequest,
  CompletionSheet,
} from '@/components/CompletionSheet/CompletionSheet';
import { Button } from '@/components/ui/button';
import {
  completionsCollection,
  trackersCollection,
  useCategories,
  useCompletions,
  useTrackers,
} from '@/lib/collections';
import { complete, type Removal, removeCompletion, restoreCompletion } from '@/lib/completions';
import { feel } from '@/lib/feedback';
import { haptics } from '@/lib/haptics';
import { closeDetail, detailPane, showDetail } from '@/lib/splitView';
import { useTags, useTrackerTagIds } from '@/lib/tags';
import { deleteTracker, restoreTracker } from '@/lib/trackers';
import {
  durationText,
  ENERGY_NAMES,
  ESCALATION_NAMES,
  fullDate,
  missedText,
  notesText,
  PRIORITY_NAMES,
  SCHEDULE_TYPE_TEXT,
  scheduleText,
  shortDate,
  statusText,
  timingText,
} from '@/lib/trackerText';
import { useToday } from '@/lib/useToday';

const detailKey = (trackerId: string) => `tracker:${trackerId}`;

/**
 * Opens a tracker's detail: in the pane beside the page where the screen splits, and in a sheet
 * on a phone (`DetailPane`). Opening another replaces it.
 */
export function openTrackerDetail(trackerId: string) {
  showDetail({
    key: detailKey(trackerId),
    title: trackersCollection.get(trackerId)?.name ?? 'Tracker',
    content: <TrackerDetail trackerId={trackerId} />,
  });
}

const none: Completion[] = [];

/** A tracker's detail. Its edit form is a page of its own. */
export function TrackerDetail({ trackerId }: { trackerId: string }) {
  const { trackers, isLoading } = useTrackers();
  const tracker = trackers.find(({ id }) => id === trackerId);

  // The title follows a rename, also one from another device.
  const name = tracker?.name;
  useEffect(() => {
    const shown = detailPane.get();
    if (name !== undefined && shown?.key === detailKey(trackerId) && shown.title !== name) {
      detailPane.set({ ...shown, title: name });
    }
  }, [name, trackerId]);
  // Removed for good, here or elsewhere: there is nothing left to show.
  const gone = !isLoading && !tracker;
  useEffect(() => {
    if (gone && detailPane.get()?.key === detailKey(trackerId)) closeDetail();
  }, [gone, trackerId]);

  return tracker ? <TrackerView tracker={tracker} /> : null;
}

function TrackerView({ tracker }: { tracker: Tracker }) {
  const navigate = useNavigate();
  const today = useToday();
  const completions = useCompletions().byTracker.get(tracker.id) ?? none;
  const { categories } = useCategories();
  const { tags } = useTags();
  const { tagIds } = useTrackerTagIds(tracker.id);
  const state = trackerState(tracker, completions, today);
  const category = categories.find(({ id }) => id === tracker.categoryId);
  const trackerTags = tags.filter(({ id }) => tagIds.includes(id));
  const missed = missedText(state, today);
  const notes = notesText(tracker.notes);
  const deleted = tracker.deletedAt !== null;
  const type = SCHEDULE_TYPE_TEXT[tracker.scheduleType];
  const TypeIcon = tracker.scheduleType === 'relative' ? RotateCcw : CalendarDays;
  const timing = [
    tracker.leadDays !== null && `Lead time ${tracker.leadDays}d`,
    tracker.escalation !== 'standard' && `${ESCALATION_NAMES[tracker.escalation]} escalation`,
    tracker.priority !== 'normal' && `${PRIORITY_NAMES[tracker.priority]} priority`,
  ].filter(Boolean);

  // The last change's outcome, with Undo, in the detail rather than a toast: a sheet on a phone is
  // modal, and a toast outside it could be neither read nor reached.
  const [last, setLast] = useState<{
    message: string;
    undo: () => void;
    /** Beside what made it: Bounce at the top, or the history. */
    where: 'top' | 'history';
  } | null>(null);
  const [sheet, setSheet] = useState<CompletionRequest | null>(null);
  const undoRemoval = (id: string) => () => removeCompletion(id);

  function bounce() {
    const id = complete(tracker.id);
    if (id === null) return;
    const rows = [...completionsCollection.values()]
      .filter(({ trackerId }) => trackerId === tracker.id)
      .map((row) => ({ ...row, completedAt: new Date(row.completedAt) }));
    const outcome = completionOutcome(tracker, rows, id, today);
    feel(outcome.kind === 'satisfiesNothing' ? 'logged' : 'bounce');
    const message =
      outcome.kind === 'satisfiesNothing' && outcome.nextDueOn
        ? `Logged. ${shortDate(outcome.nextDueOn, today)} is still due.`
        : `${tracker.name} bounced.`;
    setLast({
      message,
      // Quiet when there was nothing left to undo, such as a completion another device removed.
      undo: () => {
        if (removeCompletion(id)) feel('undo');
      },
      where: 'top',
    });
  }

  function undo() {
    last?.undo();
    setLast(null);
  }

  function logged(id: string, on: string) {
    setLast({
      message: `Logged ${shortDate(on, today)}.`,
      undo: undoRemoval(id),
      where: 'history',
    });
  }

  function removed(removal: Removal) {
    setLast({
      message: `Removed the entry for ${shortDate(removal.completion.completedOn, today)}.`,
      undo: () => restoreCompletion(removal),
      where: 'history',
    });
  }

  function edit() {
    haptics.selection();
    closeDetail();
    void navigate({ to: '/trackers/$trackerId/edit', params: { trackerId: tracker.id } });
  }

  function remove() {
    haptics.warning();
    deleteTracker(tracker.id);
    closeDetail();
    toast(`${tracker.name} deleted.`, {
      action: { label: 'Undo', onClick: () => restoreTracker(tracker.id) },
    });
  }

  return (
    <div className="flex flex-col gap-5 pb-1">
      {deleted ? (
        <p role="status" className="rounded-xl bg-foreground/[0.05] px-3 py-2 text-sm">
          Deleted. It keeps its history and counts nowhere until it is restored.
        </p>
      ) : (
        <div className="flex flex-col gap-1">
          <p className="font-display font-semibold text-2xl tracking-[-0.01em]">
            {statusText(state, today)}
          </p>
          <p className="text-muted-foreground text-sm tabular-nums">
            {timingText(tracker, state, today)}
          </p>
          {missed && <p className="text-sm">{missed}</p>}
          {/* Where the due-line meter goes, once there is one. */}
          <div data-due-meter="" className="mt-2 h-2" aria-hidden />
        </div>
      )}

      <div className="flex gap-2">
        {deleted ? (
          <Button
            className="flex-1"
            onClick={() => {
              haptics.success();
              restoreTracker(tracker.id);
            }}
          >
            <Undo2 aria-hidden />
            Restore
          </Button>
        ) : (
          <>
            <Button className="flex-1" onClick={bounce}>
              Bounce
            </Button>
            <Button variant="outline" className="flex-1" onClick={edit}>
              Edit
            </Button>
          </>
        )}
      </div>
      <div aria-live="polite" className="-mt-3 empty:hidden">
        {last?.where === 'top' && <UndoNotice message={last.message} onUndo={undo} />}
      </div>

      <dl className="flex flex-col divide-y divide-border/70 text-sm">
        <Row term="Schedule">
          <span className="flex items-start gap-2">
            <TypeIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
            <span className="flex flex-col">
              <span>{scheduleText(tracker)}</span>
              <span className="text-muted-foreground text-xs">
                {type.name}. {type.explained}
              </span>
            </span>
          </span>
        </Row>
        {state.dueOn && (
          <Row term="Due">
            <time dateTime={state.dueOn}>{fullDate(state.dueOn)}</time>
          </Row>
        )}
        <Row term="Last done">
          {state.lastCompletedOn ? (
            <time dateTime={state.lastCompletedOn}>{fullDate(state.lastCompletedOn)}</time>
          ) : (
            'Not logged yet'
          )}
        </Row>
        {category && (
          <Row term="Category">
            <span className="flex items-center gap-1.5">
              <CategoryMark icon={category.icon} color={category.color} />
              {category.name}
            </span>
          </Row>
        )}
        {trackerTags.length > 0 && (
          <Row term="Tags">
            <ul className="flex flex-wrap gap-1">
              {trackerTags.map((tag) => (
                <li key={tag.id} className="rounded-lg bg-foreground/[0.06] px-2 py-0.5 text-xs">
                  {tag.name}
                </li>
              ))}
            </ul>
          </Row>
        )}
        {tracker.durationMinutes !== null && (
          <Row term="Duration">{durationText(tracker.durationMinutes)}</Row>
        )}
        {tracker.energy !== null && <Row term="Energy">{ENERGY_NAMES[tracker.energy]}</Row>}
        {timing.length > 0 && <Row term="Timing">{timing.join(' · ')}</Row>}
      </dl>

      {notes.length > 0 && (
        <section aria-label="Notes" className="flex flex-col gap-1.5 text-sm">
          <h3 className="text-muted-foreground text-xs">Notes</h3>
          {notes.map((paragraph, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: paragraphs have no ids and may repeat.
            <p key={index} className="break-words">
              {paragraph}
            </p>
          ))}
        </section>
      )}

      <CompletionHistory
        completions={completions}
        today={today}
        dueOn={deleted ? null : state.dueOn}
        onLogPast={() => {
          haptics.selection();
          setSheet({ kind: 'log', trackerId: tracker.id, trackerName: tracker.name });
        }}
        onEdit={(completionId) => setSheet({ kind: 'edit', completionId })}
        notice={last?.where === 'history' && <UndoNotice message={last.message} onUndo={undo} />}
      />
      <CompletionSheet
        request={sheet}
        onClose={() => setSheet(null)}
        onLogged={logged}
        onRemoved={removed}
      />

      {!deleted && (
        <Button variant="ghost" className="self-start text-destructive" onClick={remove}>
          <Trash2 aria-hidden />
          Delete tracker
        </Button>
      )}
    </div>
  );
}

function UndoNotice({ message, onUndo }: { message: string; onUndo: () => void }) {
  return (
    <div className="flex min-h-11 items-center gap-2 rounded-xl bg-foreground/[0.05] pl-3 text-sm">
      <p className="min-w-0 flex-1">{message}</p>
      <Button variant="ghost" onClick={onUndo}>
        Undo
      </Button>
    </div>
  );
}

function Row({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="flex min-h-11 items-start gap-3 py-2.5">
      <dt className="w-24 shrink-0 text-muted-foreground">{term}</dt>
      <dd className="min-w-0 flex-1">{children}</dd>
    </div>
  );
}
