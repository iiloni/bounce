import type { Escalation, Priority, Tag, Tracker } from '@bounce/shared';
import { Flag, Tag as TagMark, Trash2, X } from 'lucide-react';
import { motion, useTransform } from 'motion/react';
import { type ComponentType, type ReactNode, useId, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { OnPageSurface } from '@/components/CatalogSearch/CatalogSearch';
import { type Choice, ChoiceGroup } from '@/components/ChoiceGroup/ChoiceGroup';
import { ColorTagPicker } from '@/components/ColorTagPicker/ColorTagPicker';
import { IconButton } from '@/components/IconButton/IconButton';
import { ManagementSurface } from '@/components/ManagementSurface/ManagementSurface';
import { TagPicker } from '@/components/TagPicker/TagPicker';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { MIXED, sharedValue } from '@/lib/catalogSelection';
import { dockScrollProgress } from '@/lib/dockScroll';
import { haptics } from '@/lib/haptics';
import { usePageSurface } from '@/lib/pageSurface';
import {
  type BulkEdit,
  deleteTrackers,
  editTrackers,
  restoreTrackers,
  undoBulkEdit,
} from '@/lib/trackers';
import { ESCALATION_NAMES, PRIORITY_NAMES } from '@/lib/trackerText';
import { cn } from '@/lib/utils';

export const plural = (count: number, one = 'tracker', many = 'trackers') =>
  `${count} ${count === 1 ? one : many}`;

/** How long a bulk action's Undo stays on offer: longer than a toast's usual, for a bigger change. */
const BULK_TOAST_MS = 8000;

type Panel = 'tags' | 'timing';

export interface BulkActionsProps {
  /** The selected trackers, those a search or filter hides included. */
  trackers: readonly Tracker[];
  /** Each tracker's secondary tags. */
  tagIds: ReadonlyMap<string, readonly string[]>;
  tags: readonly Tag[];
  /** How many of them a search or filter hides. */
  hidden: number;
  /** Whether some trackers shown are not selected yet. */
  canSelectAll: boolean;
  onSelectAll: () => void;
  onClear: () => void;
  desktop: boolean;
}

/**
 * Throw's bulk actions for the catalog's selection, on Bounce's floating glass: how many are
 * selected, Select all and Clear, and what can change for all of them at once. Tags and Priority
 * & timing open a sheet whose Apply is one write with Undo; Delete deletes them at once, with Undo.
 * On a phone it takes the search bar's place above the dock; on a desktop it floats at the foot of
 * the page.
 */
export function BulkActions(props: BulkActionsProps) {
  const { trackers, hidden, canSelectAll, onSelectAll, onClear, desktop } = props;
  const surface = usePageSurface();
  const [panel, setPanel] = useState<Panel | null>(null);
  const ids = trackers.map((tracker) => tracker.id);
  // On a phone it follows the dock as it slides away, as the search bar does.
  const y = useTransform(() => {
    const progress = desktop ? 0 : dockScrollProgress.get();
    return progress === 0 ? 0 : `calc(${progress} * (var(--dock-height) + 0.5rem))`;
  });

  function onDelete() {
    const deleted = deleteTrackers(ids);
    if (deleted.length === 0) return;
    haptics.warning();
    onClear();
    const only = deleted.length === 1 ? trackers.find(({ id }) => id === deleted[0]) : undefined;
    toast(only ? `${only.name} deleted.` : `${plural(deleted.length)} deleted.`, {
      id: 'bulk-delete',
      duration: BULK_TOAST_MS,
      action: {
        label: 'Undo',
        onClick: () => {
          if (restoreTrackers(deleted).length > 0) haptics.success();
        },
      },
    });
  }

  return (
    <OnPageSurface>
      <motion.div
        data-bulk-actions=""
        style={{ x: surface?.x, y }}
        className={cn(
          'pointer-events-none fixed z-30 flex justify-center',
          desktop
            ? 'right-[calc(var(--detail-pane,0px)+1rem)] bottom-[calc(var(--safe-bottom)+1rem)] left-[calc(var(--side-dock-left)+var(--side-dock-width)+1rem)]'
            : 'inset-x-0 bottom-[calc(var(--dock-bottom)+var(--dock-height)+0.5rem)] pr-[calc(var(--detail-pane,0px)+max(0.75rem,var(--safe-right)))] pl-[max(0.75rem,var(--safe-left))]',
        )}
      >
        <motion.section
          aria-label="Selected trackers"
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          className={cn(
            'glass pointer-events-auto flex w-full flex-wrap items-center gap-1 rounded-[var(--dock-radius)] p-1.5 shadow-[0_10px_30px_-10px_var(--glass-shadow)]',
            desktop ? 'max-w-2xl' : 'max-w-md',
          )}
        >
          <IconButton label="Clear selection" onClick={onClear}>
            <X />
          </IconButton>
          <p
            role="status"
            className="flex min-w-0 flex-1 flex-col px-1 font-semibold text-sm leading-tight"
          >
            <span>{trackers.length} selected</span>
            {hidden > 0 && (
              <span className="font-normal text-muted-foreground text-xs">
                {hidden} hidden by search or filters
              </span>
            )}
          </p>
          {canSelectAll && (
            <Button variant="ghost" className="rounded-full" onClick={onSelectAll}>
              Select all
            </Button>
          )}
          <div
            className={cn(
              'grid grid-cols-3 gap-1',
              desktop ? 'ml-1 border-foreground/10 border-l pl-1' : 'w-full',
            )}
          >
            <Action icon={TagMark} label="Tags" onClick={() => setPanel('tags')} />
            <Action icon={Flag} label="Priority" onClick={() => setPanel('timing')} />
            <Action icon={Trash2} label="Delete" destructive onClick={onDelete} />
          </div>
        </motion.section>
      </motion.div>
      <BulkSheets {...props} panel={panel} onClose={() => setPanel(null)} />
    </OnPageSurface>
  );
}

function Action({
  icon: Icon,
  label,
  destructive = false,
  onClick,
}: {
  icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
  label: string;
  destructive?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={() => {
        haptics.toggle();
        onClick();
      }}
      className={cn(
        'flex min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-xl px-3 font-medium text-sm outline-none transition-colors hover:bg-foreground/[0.07] focus-visible:ring-2 focus-visible:ring-ring/70',
        destructive && 'text-destructive',
      )}
    >
      <Icon className="size-4 shrink-0" aria-hidden />
      {label}
    </button>
  );
}

/** The sheets of Tags and Priority & timing. Each starts afresh from the selection as it opens. */
function BulkSheets({
  trackers,
  tagIds,
  tags,
  panel,
  onClose,
}: BulkActionsProps & { panel: Panel | null; onClose: () => void }) {
  const count = plural(trackers.length);
  const apply = (edit: BulkEdit) => {
    const undo = editTrackers(
      trackers.map(({ id }) => id),
      edit,
    );
    onClose();
    if (!undo) return;
    haptics.success();
    const changed = new Set([
      ...undo.fields.map(({ id }) => id),
      ...undo.added.map(({ trackerId }) => trackerId),
      ...undo.removed.map(({ trackerId }) => trackerId),
    ]).size;
    toast(`Updated ${plural(changed)}.`, {
      id: 'bulk-edit',
      duration: BULK_TOAST_MS,
      action: {
        label: 'Undo',
        onClick: () => {
          if (undoBulkEdit(undo)) haptics.undo();
        },
      },
    });
  };
  return (
    <>
      <ManagementSurface open={panel === 'tags'} title={`Tags of ${count}`} onClose={onClose}>
        {panel === 'tags' && (
          <BulkTags
            trackers={trackers}
            tagIds={tagIds}
            tags={tags}
            onApply={apply}
            onCancel={onClose}
          />
        )}
      </ManagementSurface>
      <ManagementSurface
        open={panel === 'timing'}
        title={`Priority & timing of ${count}`}
        onClose={onClose}
      >
        {panel === 'timing' && (
          <BulkTiming trackers={trackers} onApply={apply} onCancel={onClose} />
        )}
      </ManagementSurface>
    </>
  );
}

function SheetFooter({
  canApply,
  count,
  onApply,
  onCancel,
  className = 'mt-5',
}: {
  className?: string;
  canApply: boolean;
  count: number;
  onApply: () => void;
  onCancel: () => void;
}) {
  return (
    <div className={cn('flex justify-end gap-2', className)}>
      <Button variant="ghost" className="rounded-full" onClick={onCancel}>
        Cancel
      </Button>
      <Button className="rounded-full" disabled={!canApply} onClick={onApply}>
        Apply to {plural(count)}
      </Button>
    </div>
  );
}

function Heading({ children }: { children: ReactNode }) {
  return <h3 className="mb-2 px-1 font-medium text-muted-foreground text-xs">{children}</h3>;
}

/**
 * The primary tag, picked for all of them by its color, and the secondary tags, each checked when
 * every tracker has it and mixed when some do. Only the tags changed here change, so each
 * tracker keeps its other secondary tags.
 */
export function BulkTags({
  trackers,
  tagIds,
  tags,
  onApply,
  onCancel,
}: {
  trackers: readonly Tracker[];
  tagIds: ReadonlyMap<string, readonly string[]>;
  tags: readonly Tag[];
  onApply: (edit: BulkEdit) => void;
  onCancel: () => void;
}) {
  const shared = sharedValue(trackers.map((tracker) => tracker.primaryTagId));
  const [primary, setPrimary] = useState<string | null | undefined>(undefined);
  const [secondary, setSecondary] = useState<ReadonlyMap<string, boolean>>(new Map());
  const held = useMemo(() => {
    const counts = new Map<string, number>();
    for (const { id } of trackers)
      for (const tagId of new Set(tagIds.get(id))) counts.set(tagId, (counts.get(tagId) ?? 0) + 1);
    return counts;
  }, [trackers, tagIds]);
  const checked = tags
    .filter((tag) => secondary.get(tag.id) ?? held.get(tag.id) === trackers.length)
    .map((tag) => tag.id);
  const mixed = tags
    .filter((tag) => !secondary.has(tag.id) && (held.get(tag.id) ?? 0) > 0)
    .filter((tag) => held.get(tag.id) !== trackers.length)
    .map((tag) => tag.id);
  // A primary they do not share is no tag's, so neither a color nor "No primary tag" is marked.
  const shownPrimary = primary !== undefined ? primary : shared === MIXED ? '' : shared;
  const changes = primary !== undefined || secondary.size > 0;
  return (
    <>
      <section aria-label="Primary tag" className="mb-5">
        <Heading>Primary tag{primary === undefined && shared === MIXED ? ' · Mixed' : ''}</Heading>
        <ColorTagPicker tags={tags} primaryTagId={shownPrimary} onChange={setPrimary} />
      </section>
      <Heading>Secondary tags</Heading>
      <TagPicker
        tags={tags}
        primaryTagId={shownPrimary || null}
        secondaryTagIds={checked}
        mixedTagIds={mixed}
        onChange={(id, present) => {
          const next = new Map(secondary);
          // Back to how they were, which leaves a mixed tag mixed.
          const all = held.get(id) === trackers.length;
          const none = !held.get(id);
          if ((present && all) || (!present && none)) next.delete(id);
          else next.set(id, present);
          setSecondary(next);
        }}
      />
      <SheetFooter
        canApply={changes}
        count={trackers.length}
        onCancel={onCancel}
        onApply={() => {
          const entries = [...secondary];
          onApply({
            changes: primary !== undefined ? { primaryTagId: primary } : {},
            tags: {
              added: entries.filter(([, present]) => present).map(([id]) => id),
              removed: entries.filter(([, present]) => !present).map(([id]) => id),
            },
          });
        }}
      />
    </>
  );
}

const KEEP = 'mixed';
type Keep = typeof KEEP;
type Lead = Keep | 'default' | 'custom';

/** Choices of `names`, with Mixed first while the trackers do not share one, which keeps each. */
function choices<T extends string>(
  names: Record<T, string>,
  mixed: boolean,
  legend: string,
): Choice<T | Keep>[] {
  return [
    ...(mixed ? [{ value: KEEP, label: 'Mixed', name: `Keep each ${legend}` } as const] : []),
    ...(Object.keys(names) as T[]).map((value) => ({ value, label: names[value] })),
  ];
}

/**
 * Priority, escalation and lead time, for all of them. Each starts at the value they share, or
 * at Mixed, which leaves each tracker's as it is; only a field moved off it changes.
 */
export function BulkTiming({
  trackers,
  onApply,
  onCancel,
}: {
  trackers: readonly Tracker[];
  onApply: (edit: BulkEdit) => void;
  onCancel: () => void;
}) {
  const id = useId();
  const sharedPriority = sharedValue(trackers.map((tracker) => tracker.priority));
  const sharedEscalation = sharedValue(trackers.map((tracker) => tracker.escalation));
  const sharedLead = sharedValue(trackers.map((tracker) => tracker.leadDays));
  const initialLead: Lead =
    sharedLead === MIXED ? KEEP : sharedLead === null ? 'default' : 'custom';
  const [priority, setPriority] = useState<Priority | Keep>(
    sharedPriority === MIXED ? KEEP : sharedPriority,
  );
  const [escalation, setEscalation] = useState<Escalation | Keep>(
    sharedEscalation === MIXED ? KEEP : sharedEscalation,
  );
  const [lead, setLead] = useState<Lead>(initialLead);
  const [days, setDays] = useState(
    sharedLead !== MIXED && sharedLead !== null ? String(sharedLead) : '',
  );
  const leadDays = Number(days);
  const validDays = days !== '' && Number.isInteger(leadDays) && leadDays >= 1 && leadDays <= 365;

  const changes: BulkEdit['changes'] = {
    ...(priority !== KEEP && priority !== sharedPriority ? { priority } : {}),
    ...(escalation !== KEEP && escalation !== sharedEscalation ? { escalation } : {}),
    ...(lead === 'default' && sharedLead !== null ? { leadDays: null } : {}),
    ...(lead === 'custom' && validDays && leadDays !== sharedLead ? { leadDays } : {}),
  };
  const canApply = Object.keys(changes).length > 0 && (lead !== 'custom' || validDays);
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (canApply) onApply({ changes });
      }}
    >
      <ChoiceGroup<Priority | Keep>
        legend="Priority"
        name={`${id}-priority`}
        value={priority}
        onChange={setPriority}
        options={choices(PRIORITY_NAMES, sharedPriority === MIXED, 'priority')}
        description="How much it weighs in Home Freshness and in the order of Needs Bounce."
      />
      <ChoiceGroup<Escalation | Keep>
        legend="Escalation"
        name={`${id}-escalation`}
        value={escalation}
        onChange={setEscalation}
        options={choices(ESCALATION_NAMES, sharedEscalation === MIXED, 'escalation')}
        description="Once overdue, how quickly it grows urgent."
      />
      <ChoiceGroup<Lead>
        legend="Lead time"
        name={`${id}-lead`}
        value={lead}
        onChange={setLead}
        options={[
          ...(sharedLead === MIXED
            ? [{ value: KEEP, label: 'Mixed', name: 'Keep each lead time' } as const]
            : []),
          { value: 'default', label: 'Default', name: 'Default lead time' },
          { value: 'custom', label: 'Custom', name: 'Custom lead time' },
        ]}
        below={
          lead === 'custom' && (
            // biome-ignore lint/a11y/noLabelWithoutControl: the control is its child.
            <label className="mt-1 flex items-center gap-2 text-sm">
              <Input
                type="number"
                inputMode="numeric"
                required
                min={1}
                max={365}
                value={days}
                onChange={(event) => setDays(event.target.value)}
                aria-label="Lead time in days"
                className="w-24"
              />
              days before it is due
            </label>
          )
        }
        description={
          lead === 'default'
            ? 'It moves to Coming Up a week before it is due, or a quarter of the way through a shorter interval.'
            : lead === 'custom'
              ? 'It moves to Coming Up this many days before it is due.'
              : undefined
        }
      />
      <SheetFooter
        className="mt-1"
        canApply={canApply}
        count={trackers.length}
        onCancel={onCancel}
        onApply={() => onApply({ changes })}
      />
    </form>
  );
}
