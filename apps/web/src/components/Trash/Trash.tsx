import type { Tracker } from '@bounce/shared';
import { ChevronDown, RotateCcw, Trash2 } from 'lucide-react';
import { type ReactNode, useId, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { plural } from '@/components/BulkActions/BulkActions';
import { IconButton } from '@/components/IconButton/IconButton';
import { ManagementSurface } from '@/components/ManagementSurface/ManagementSurface';
import { Button } from '@/components/ui/button';
import { haptics } from '@/lib/haptics';
import { closeDetail, detailPane } from '@/lib/splitView';
import { deleteTrackers, removeTrackers, restoreTrackers } from '@/lib/trackers';
import { cn } from '@/lib/utils';

/** Where a tracker's detail is, which `openTrackerDetail` names after it. */
const DETAIL_PREFIX = 'tracker:';

/** The words a removal for good is confirmed with: what goes with them, and that it is final. */
export function removeText(count: number) {
  return count === 1
    ? 'Its completion history, tags and reminders are removed with it. This cannot be undone.'
    : 'Their completion history, tags and reminders are removed with them. This cannot be undone.';
}

/**
 * Throw's trash, for the catalog: deleted trackers, collapsed behind a calm bar with their count.
 * Each keeps its history, to open, restore or remove for good; several can be chosen to restore
 * or remove together. Removing for good asks first, as nothing brings it back.
 */
export function Trash({
  trackers,
  onSelectTracker,
}: {
  trackers: readonly Tracker[];
  onSelectTracker: (trackerId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [removing, setRemoving] = useState<readonly Tracker[] | null>(null);
  const id = useId();
  // A tracker restored or removed elsewhere is let go.
  const selected = useMemo(
    () => trackers.filter((tracker) => chosen.has(tracker.id)),
    [trackers, chosen],
  );
  const all = selected.length === trackers.length;

  function choose(trackerId: string, present: boolean) {
    haptics.selection();
    const next = new Set(selected.map((tracker) => tracker.id));
    if (present) next.add(trackerId);
    else next.delete(trackerId);
    setChosen(next);
  }

  function restore(restoring: readonly Tracker[]) {
    const restored = restoreTrackers(restoring.map((tracker) => tracker.id));
    if (restored.length === 0) return;
    haptics.success();
    setChosen(new Set());
    if (restored.length === 1) return;
    toast(`Restored ${plural(restored.length)}.`, {
      id: 'bulk-restore',
      action: { label: 'Undo', onClick: () => deleteTrackers(restored) },
    });
  }

  function remove() {
    if (!removing) return;
    const removed = removeTrackers(removing.map((tracker) => tracker.id));
    setRemoving(null);
    setChosen(new Set());
    if (removed.length === 0) return;
    haptics.warning();
    const key = detailPane.get()?.key;
    if (key?.startsWith(DETAIL_PREFIX) && removed.includes(key.slice(DETAIL_PREFIX.length)))
      closeDetail();
    const only = removed.length === 1 ? removing.find(({ id }) => id === removed[0]) : undefined;
    toast(only ? `${only.name} removed for good.` : `${plural(removed.length)} removed for good.`, {
      id: 'bulk-remove',
    });
  }

  const multiple = trackers.length > 1;
  return (
    <section aria-labelledby={`${id}-heading`} className="flex flex-col gap-3">
      <h2 id={`${id}-heading`}>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen(!open)}
          className="flex min-h-12 w-full cursor-pointer items-center gap-2 rounded-2xl bg-foreground/[0.04] px-4 text-left font-display font-semibold text-base text-muted-foreground outline-none transition-colors hover:bg-foreground/[0.07] hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <span className="flex-1">Deleted</span>
          <Count value={trackers.length} />
          <ChevronDown
            className={cn('size-4 transition-transform', open && 'rotate-180')}
            aria-hidden
          />
        </button>
      </h2>
      <div id={id} hidden={!open} className="flex flex-col gap-2">
        {open && (
          <>
            <p className="px-1 text-muted-foreground text-sm">
              Deleted trackers keep their history until they are removed for good.
            </p>
            {multiple && (
              <div className="flex min-h-11 flex-wrap items-center gap-1 px-1">
                <label className="mr-auto flex min-h-11 cursor-pointer items-center gap-3 pr-2 pl-3 text-sm">
                  <input
                    type="checkbox"
                    checked={all}
                    ref={(input) => {
                      if (input) input.indeterminate = selected.length > 0 && !all;
                    }}
                    onChange={() => {
                      haptics.selection();
                      setChosen(new Set(all ? [] : trackers.map((tracker) => tracker.id)));
                    }}
                    className="size-4 accent-brand"
                  />
                  {selected.length > 0 ? `${selected.length} chosen` : 'Choose all'}
                </label>
                {selected.length > 0 && (
                  <>
                    <Button
                      variant="ghost"
                      className="rounded-full"
                      onClick={() => restore(selected)}
                    >
                      <RotateCcw aria-hidden />
                      Restore
                    </Button>
                    <Button
                      variant="ghost"
                      className="rounded-full text-destructive hover:text-destructive"
                      onClick={() => setRemoving(selected)}
                    >
                      <Trash2 aria-hidden />
                      Remove for good
                    </Button>
                  </>
                )}
              </div>
            )}
            <ul className="flex flex-col divide-y divide-border/70 rounded-2xl border border-border/70 border-dashed">
              {trackers.map((tracker) => (
                <li
                  key={tracker.id}
                  className={cn(
                    'flex min-h-14 items-center gap-1 py-1 pr-2',
                    multiple ? 'pl-1' : 'pl-4',
                  )}
                >
                  {multiple && (
                    <label className="flex size-11 shrink-0 cursor-pointer items-center justify-center">
                      <input
                        type="checkbox"
                        aria-label={`Choose ${tracker.name}`}
                        checked={chosen.has(tracker.id)}
                        onChange={(event) => choose(tracker.id, event.target.checked)}
                        className="size-4 accent-brand"
                      />
                    </label>
                  )}
                  <button
                    type="button"
                    onClick={() => onSelectTracker(tracker.id)}
                    className="min-h-11 min-w-0 flex-1 cursor-pointer break-words text-left text-muted-foreground outline-none hover:text-foreground hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
                  >
                    {tracker.name}
                  </button>
                  <Button
                    variant="ghost"
                    aria-label={`Restore ${tracker.name}`}
                    onClick={() => restore([tracker])}
                  >
                    <RotateCcw aria-hidden />
                    Restore
                  </Button>
                  <IconButton
                    label={`Remove ${tracker.name} for good`}
                    className="text-destructive hover:text-destructive"
                    onClick={() => setRemoving([tracker])}
                  >
                    <Trash2 />
                  </IconButton>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
      <ManagementSurface
        open={removing !== null}
        title={
          removing?.length === 1
            ? `Remove ${removing[0]?.name} for good?`
            : `Remove ${plural(removing?.length ?? 0)} for good?`
        }
        onClose={() => setRemoving(null)}
      >
        {removing && (
          <RemoveConfirm
            count={removing.length}
            onCancel={() => setRemoving(null)}
            onRemove={remove}
          />
        )}
      </ManagementSurface>
    </section>
  );
}

function RemoveConfirm({
  count,
  onCancel,
  onRemove,
}: {
  count: number;
  onCancel: () => void;
  onRemove: () => void;
}) {
  return (
    <>
      <p className="mb-5 text-muted-foreground text-sm">{removeText(count)}</p>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" className="rounded-full" onClick={onCancel}>
          Cancel
        </Button>
        <Button variant="destructive" className="rounded-full" onClick={onRemove}>
          Remove for good
        </Button>
      </div>
    </>
  );
}

export function Count({ value }: { value: ReactNode }) {
  return (
    <span className="min-w-6 rounded-full bg-foreground/[0.07] px-2 py-0.5 text-center font-semibold text-muted-foreground text-xs tabular-nums">
      {value}
    </span>
  );
}
