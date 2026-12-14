import {
  type Escalation,
  hasDueDates,
  type Priority,
  type Tag,
  type Tracker,
} from '@bounce/shared';
import { CheckCheck, Flag, type LucideIcon, Tags, Trash2 } from 'lucide-react';
import { motion } from 'motion/react';
import { type ComponentProps, useId, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { type Choice, ChoiceGroup } from '@/components/ChoiceGroup/ChoiceGroup';
import { ColorTagPicker } from '@/components/ColorTagPicker/ColorTagPicker';
import { Hint } from '@/components/Hint/Hint';
import { ManagementSurface } from '@/components/ManagementSurface/ManagementSurface';
import { type NewTagRequest, NewTagSheet } from '@/components/NewTag/NewTag';
import { TagPicker } from '@/components/TagPicker/TagPicker';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { MIXED, sharedValue } from '@/lib/catalogSelection';
import { haptics } from '@/lib/haptics';
import { springs } from '@/lib/motion';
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
  /** Whether some trackers shown are not selected yet. */
  canSelectAll: boolean;
  onSelectAll: () => void;
  /** Ends selecting, after an action that is done with the selection. */
  onDone: () => void;
}

/**
 * Actions for the selected trackers, in the page header's toolbar as Catch's `SelectionToolbar`
 * has them: Select all, then Tags and Priority & timing, which open a sheet whose Apply is one
 * write with Undo, and Delete, which deletes them at once, with Undo, and ends selecting.
 */
export function SelectionToolbar(props: BulkActionsProps) {
  const { trackers, canSelectAll, onSelectAll, onDone } = props;
  // Timing only shapes how a tracker comes due: with no schedule, there is none to set.
  const timed = trackers.some(({ scheduleType }) => scheduleType !== 'none');
  const [panel, setPanel] = useState<Panel | null>(null);

  function onDelete() {
    const deleted = deleteTrackers(trackers.map((tracker) => tracker.id));
    if (deleted.length === 0) return;
    haptics.warning();
    onDone();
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
    <div role="toolbar" aria-label="Selected trackers" className="flex items-center">
      {canSelectAll && <ToolbarButton label="Select all" icon={CheckCheck} onClick={onSelectAll} />}
      <ToolbarButton
        label="Tags"
        icon={Tags}
        onClick={() => {
          haptics.toggle();
          setPanel('tags');
        }}
      />
      {timed && (
        <ToolbarButton
          label="Priority & timing"
          icon={Flag}
          onClick={() => {
            haptics.toggle();
            setPanel('timing');
          }}
        />
      )}
      <ToolbarButton label="Delete" icon={Trash2} onClick={onDelete} />
      <BulkSheets {...props} panel={panel} onClose={() => setPanel(null)} />
    </div>
  );
}

type ToolbarButtonProps = Omit<ComponentProps<typeof motion.button>, 'children'> & {
  label: string;
  icon: LucideIcon;
};

/** Catch's header toolbar button, as tall as the header's other controls. */
function ToolbarButton({ label, icon: Icon, ...props }: ToolbarButtonProps) {
  return (
    <Hint label={label} side="bottom">
      <motion.button
        type="button"
        aria-label={label}
        whileTap={{ scale: 0.88 }}
        transition={springs.snappy}
        className="flex size-11 cursor-pointer items-center justify-center rounded-full outline-none hover:bg-foreground/[0.06] focus-visible:ring-[3px] focus-visible:ring-ring/50"
        {...props}
      >
        <Icon className="size-5" aria-hidden />
      </motion.button>
    </Hint>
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
  // Priority & timing leaves trackers with no schedule as they are, so a schedule given later
  // starts from their own values.
  const timed = trackers.filter(({ scheduleType }) => scheduleType !== 'none');
  const untimed = trackers.length - timed.length;
  const apply = (edit: BulkEdit, to: readonly Tracker[] = trackers) => {
    const undo = editTrackers(
      to.map(({ id }) => id),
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
        title={`Priority & timing of ${plural(timed.length)}`}
        onClose={onClose}
      >
        {panel === 'timing' && (
          <>
            {untimed > 0 && (
              <p className="mb-4 text-muted-foreground text-sm">
                {untimed === 1
                  ? '1 tracker with no schedule is left as it is.'
                  : `${untimed} trackers with no schedule are left as they are.`}
              </p>
            )}
            <BulkTiming
              trackers={timed}
              onApply={(edit) => apply(edit, timed)}
              onCancel={onClose}
            />
          </>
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
  const mixedPrimary = primary === undefined && shared === MIXED;
  const [newTag, setNewTag] = useState<NewTagRequest | null>(null);
  const onSecondaryChange = (id: string, present: boolean) => {
    const next = new Map(secondary);
    // Back to how they were, which leaves a mixed tag mixed.
    const all = held.get(id) === trackers.length;
    const none = !held.get(id);
    if ((present && all) || (!present && none)) next.delete(id);
    else next.set(id, present);
    setSecondary(next);
  };
  // The tracker form's tag fields (`TagFields`), with what the trackers do not share marked.
  return (
    <>
      <div className="flex flex-col gap-5">
        <div className="flex flex-col gap-1">
          <p className="text-muted-foreground text-xs">
            <span aria-hidden>Primary tag</span>
            {mixedPrimary && (
              <>
                <span aria-hidden> · </span>Mixed
                <span className="sr-only">: the trackers have different primary tags</span>
              </>
            )}
          </p>
          <ColorTagPicker
            tags={tags}
            primaryTagId={shownPrimary}
            onChange={setPrimary}
            onNewTag={({ parentId, color }) =>
              setNewTag({ parentId, color, onCreated: setPrimary })
            }
            className="-mx-3"
          />
        </div>
        <div className="flex flex-col gap-1">
          <p aria-hidden className="text-muted-foreground text-xs">
            Secondary tags
          </p>
          <TagPicker
            tags={tags}
            primaryTagId={shownPrimary || null}
            secondaryTagIds={checked}
            mixedTagIds={mixed}
            onChange={onSecondaryChange}
            onNewTag={() =>
              setNewTag({ parentId: null, onCreated: (id) => onSecondaryChange(id, true) })
            }
          />
        </div>
      </div>
      <NewTagSheet request={newTag} tags={tags} onClose={() => setNewTag(null)} />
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
  // A lead counts days, or uses on a usage tracker. With both selected, it sets the days alone.
  const dated = trackers.filter(hasDueDates);
  const counted = dated.length === 0;
  const leadTrackers = counted ? trackers : dated;
  const leadFor =
    leadTrackers.length === trackers.length ? undefined : new Set(leadTrackers.map(({ id }) => id));
  const sharedLead = sharedValue(leadTrackers.map((tracker) => tracker.leadDays));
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
        if (canApply) onApply({ changes, leadFor });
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
        legend={counted ? 'Lead' : 'Lead time'}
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
                aria-label={counted ? 'Lead in uses' : 'Lead time in days'}
                className="w-24"
              />
              {counted ? 'uses before it is due' : 'days before it is due'}
            </label>
          )
        }
        description={
          [
            lead === 'default'
              ? counted
                ? 'It moves to Coming Up a quarter of its count before it is due, at most 7 uses.'
                : 'It moves to Coming Up a week before it is due, or a quarter of the way through a shorter interval.'
              : lead === 'custom'
                ? `It moves to Coming Up this many ${counted ? 'uses' : 'days'} before it is due.`
                : null,
            leadFor && 'Usage counters keep their lead, which counts uses.',
          ]
            .filter(Boolean)
            .join(' ') || undefined
        }
      />
      <SheetFooter
        className="mt-1"
        canApply={canApply}
        count={trackers.length}
        onCancel={onCancel}
        onApply={() => onApply({ changes, leadFor })}
      />
    </form>
  );
}
