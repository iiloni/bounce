import type { CalendarDate, Completion, Tracker } from '@bounce/shared';
import { trackerState } from '@bounce/shared';
import { Bell, Check, History, type LucideIcon, Tags, Undo2, X } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  CompletionForm,
  type CompletionRequest,
} from '@/components/CompletionSheet/CompletionSheet';
import { Hint } from '@/components/Hint/Hint';
import { IconButton } from '@/components/IconButton/IconButton';
import { TagFields, TimingHelpToggle } from '@/components/TrackerForm/TrackerForm';
import {
  SECTION_NAMES,
  type TrackerSection,
  TrackerSectionForm,
} from '@/components/TrackerForm/TrackerSectionForm';
import {
  PanelHeading,
  type ReminderRequest,
  RemindersPanel,
} from '@/components/TrackerReminders/TrackerReminders';
import { useBackHandler } from '@/lib/backButton';
import { bounce } from '@/lib/bounce';
import { useCompletions } from '@/lib/collections';
import { type Removal, removeCompletion, restoreCompletion } from '@/lib/completions';
import { haptics } from '@/lib/haptics';
import { springs } from '@/lib/motion';
import { useTrackerReminders } from '@/lib/reminders';
import { setPrimaryTag, setSecondaryTag, useTrackerTagIds } from '@/lib/tags';
import { restoreTracker } from '@/lib/trackers';
import { shortDate } from '@/lib/trackerText';
import { otherDialogOpen } from '@/lib/trackerView';
import { useToday } from '@/lib/useToday';
import { cn } from '@/lib/utils';

/**
 * What the dock has grown to show: the tags, the reminders, an entry to log or correct, or one
 * group of the tracker's fields from its details.
 */
export type DockPanel =
  | { kind: 'tags' }
  | { kind: 'reminders'; request: ReminderRequest }
  | { kind: 'entry'; request: CompletionRequest }
  | { kind: 'section'; section: TrackerSection };

/** What a panel is named, for the region it grows. */
function panelTitle(panel: DockPanel) {
  if (panel.kind === 'tags') return 'Tags';
  if (panel.kind === 'reminders') return 'Reminders';
  if (panel.kind === 'section') return SECTION_NAMES[panel.section];
  return panel.request.kind === 'log' ? 'Log past date' : 'Edit entry';
}

/** One for each thing a panel shows, so another fades in in its place. */
const panelKey = (panel: DockPanel) =>
  panel.kind === 'section' ? `section-${panel.section}` : panel.kind;

const none: Completion[] = [];

/**
 * The open tracker's dock, Catch's note toolbar and Throw's task dock: Tags, Reminders and Log
 * past date on one glass bar, and Bounce beside it where the main dock keeps New tracker. Each
 * grows a panel upward out of the dock, as wide as it and over the view, rather than opening a
 * sheet over it; a tap outside, Escape or Back folds it away. A deleted tracker's dock only restores it.
 */
export function TrackerDock({
  tracker,
  placement,
  panel,
  onPanel,
}: {
  tracker: Tracker;
  /** At the foot of the screen, or of the pane beside the page. */
  placement: 'screen' | 'pane';
  panel: DockPanel | null;
  onPanel: (panel: DockPanel | null) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const reduced = useReducedMotion();
  const deleted = tracker.deletedAt !== null;
  const { reminders } = useTrackerReminders(tracker.id);
  const shown = deleted ? null : panel;
  const close = () => onPanel(null);
  useBackHandler(shown !== null, close);

  // A tap anywhere but the dock, or a sheet or menu it opened, folds the panel away. Fields being
  // changed stay until they are saved or cancelled: a stray tap does not lose them.
  useEffect(() => {
    if (!shown) return;
    const outside = (event: PointerEvent) => {
      if (shown.kind === 'section') return;
      const target = event.target;
      if (!(target instanceof Element) || !target.isConnected) return;
      if (root.current?.contains(target) || otherDialogOpen()) return;
      if (target.closest('[data-sonner-toaster], [data-radix-popper-content-wrapper]')) return;
      onPanel(null);
    };
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || otherDialogOpen()) return;
      event.preventDefault();
      event.stopPropagation();
      onPanel(null);
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', onEscape, true);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', onEscape, true);
    };
  }, [shown, onPanel]);

  const toggle = (next: DockPanel) => {
    haptics.toggle();
    onPanel(shown?.kind === next.kind ? null : next);
  };

  const actions: Action[] = deleted
    ? []
    : [
        {
          id: 'tags',
          label: 'Tags',
          icon: Tags,
          expanded: shown?.kind === 'tags',
          onPress: () => toggle({ kind: 'tags' }),
        },
        {
          id: 'reminders',
          label: reminders.length > 0 ? 'Reminders' : 'Add reminder',
          icon: Bell,
          expanded: shown?.kind === 'reminders',
          filled: reminders.length > 0,
          onPress: () => toggle({ kind: 'reminders', request: null }),
        },
        {
          id: 'log',
          label: 'Log past date',
          icon: History,
          expanded: shown?.kind === 'entry',
          onPress: () =>
            toggle({
              kind: 'entry',
              request: { kind: 'log', trackerId: tracker.id, trackerName: tracker.name },
            }),
        },
      ];

  return (
    <div
      data-tracker-dock=""
      className={cn(
        'pointer-events-none inset-x-0 z-10 flex justify-center',
        placement === 'pane'
          ? 'absolute bottom-0'
          : 'fixed bottom-[var(--dock-bottom)] pr-[max(0.75rem,var(--safe-right))] pl-[max(0.75rem,var(--safe-left))] md:pl-[calc(var(--dock-inline-space)+0.75rem)]',
      )}
    >
      <motion.div
        ref={root}
        className="pointer-events-auto flex w-full max-w-md flex-col sm:max-w-lg"
        // In the pane it comes with the pane, and stays put as one tracker gives way to another.
        initial={placement === 'pane' ? false : { opacity: 0, y: reduced ? 0 : 24 }}
        animate={{ opacity: 1, y: 0 }}
        transition={reduced ? { duration: 0 } : { ...springs.smooth, bounce: 0 }}
      >
        <AnimatePresence initial={false}>
          {shown && (
            <PanelFrame
              key="panel"
              id={`${panelId}-${shown.kind}`}
              label={panelTitle(shown)}
              onClose={() => {
                haptics.selection();
                close();
              }}
            >
              <div
                className={cn(
                  'overflow-y-auto overscroll-contain px-4 pt-3 pb-4',
                  placement === 'pane'
                    ? 'max-h-[min(70dvh,calc(100dvh-var(--safe-top)-var(--safe-bottom)-var(--dock-height)-7rem))]'
                    : 'max-h-[min(70dvh,calc(100dvh-var(--safe-top)-var(--dock-bottom)-var(--dock-height)-5.5rem))]',
                )}
              >
                <AnimatePresence mode="wait" initial={false}>
                  <motion.div
                    key={panelKey(shown)}
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: reduced ? 0 : 0.12 }}
                  >
                    <PanelContent tracker={tracker} panel={shown} onPanel={onPanel} />
                  </motion.div>
                </AnimatePresence>
              </div>
            </PanelFrame>
          )}
        </AnimatePresence>
        <div className="flex items-end">
          {deleted ? (
            <div className="glass flex min-w-0 flex-1 rounded-[var(--dock-radius)]">
              <RestoreButton tracker={tracker} />
            </div>
          ) : (
            <div
              role="toolbar"
              aria-label="Tracker actions"
              className="glass grid h-[var(--dock-height)] min-w-0 flex-1 shrink-0 auto-cols-fr grid-flow-col gap-1 rounded-[var(--dock-radius)] p-1"
            >
              {actions.map((action) => (
                <DockAction
                  key={action.id}
                  action={action}
                  controls={action.expanded ? `${panelId}-${shown?.kind}` : undefined}
                />
              ))}
            </div>
          )}
          {!deleted && <BounceButton tracker={tracker} onPanel={onPanel} />}
        </div>
      </motion.div>
    </div>
  );
}

/**
 * The glass a panel grows in. It follows the height of what it shows, so one panel giving way
 * to another, or a panel's fields growing, eases rather than jumps. Close stays in its corner
 * while what it shows scrolls, so a long panel, such as Timing & Severity, closes without
 * scrolling to its Cancel.
 */
function PanelFrame({
  id,
  label,
  onClose,
  children,
}: {
  id: string;
  label: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const reduced = useReducedMotion();
  const content = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number | null>(null);
  useLayoutEffect(() => {
    const element = content.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const measure = () => setHeight(element.offsetHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return (
    <motion.div
      id={id}
      role="region"
      aria-label={label}
      className="glass-thick overflow-hidden rounded-[var(--dock-radius)]"
      initial={{ height: 0, marginBottom: 0, opacity: 0, y: reduced ? 0 : 12 }}
      animate={{ height: height ?? 'auto', marginBottom: 8, opacity: 1, y: 0 }}
      exit={{ height: 0, marginBottom: 0, opacity: 0, y: reduced ? 0 : 12 }}
      transition={reduced ? { duration: 0 } : springs.smooth}
    >
      <div ref={content} className="relative">
        {children}
        <IconButton
          label={`Close ${label.toLowerCase()}`}
          className="absolute top-3 right-2 z-10 size-11 [&_svg]:size-5"
          onClick={onClose}
        >
          <X aria-hidden />
        </IconButton>
      </div>
    </motion.div>
  );
}

type Action = {
  id: string;
  label: string;
  icon: LucideIcon;
  onPress: () => void;
  expanded: boolean;
  /** Drawn solid: the bell of a tracker that has reminders. */
  filled?: boolean;
};

/** One of the bar's controls, inset so its corners follow the dock's, as Catch's are. */
function DockAction({ action, controls }: { action: Action; controls?: string }) {
  const Icon = action.icon;
  return (
    <Hint label={action.label}>
      <motion.button
        type="button"
        aria-label={action.label}
        aria-expanded={action.expanded}
        aria-controls={controls}
        data-filled={action.filled ? '' : undefined}
        onClick={action.onPress}
        whileTap={{ scale: 0.88 }}
        transition={springs.snappy}
        className={cn(
          'relative flex items-center justify-center rounded-[calc(var(--dock-radius)-0.25rem)] outline-none transition-colors duration-200 focus-visible:ring-2 focus-visible:ring-ring/70',
          action.expanded
            ? 'bg-foreground/[0.08] text-foreground shadow-[inset_0_1px_0_var(--glass-highlight)]'
            : 'text-foreground/80 hover:bg-foreground/[0.05] hover:text-foreground',
        )}
      >
        <Icon className={cn('size-6', action.filled && 'fill-current')} aria-hidden />
      </motion.button>
    </Hint>
  );
}

/** Bounce, where the main dock keeps New tracker: one tap, with Undo and Add note in a toast. */
function BounceButton({
  tracker,
  onPanel,
}: {
  tracker: Tracker;
  onPanel: (panel: DockPanel | null) => void;
}) {
  return (
    <motion.button
      type="button"
      aria-label="Bounce"
      onClick={() =>
        bounce(tracker, {
          onAddNote: (completionId) =>
            onPanel({ kind: 'entry', request: { kind: 'edit', completionId } }),
        })
      }
      whileTap={{ scale: 0.88 }}
      transition={springs.snappy}
      className="relative ml-3 flex h-[var(--dock-height)] shrink-0 items-center justify-center gap-1.5 rounded-[var(--dock-radius)] bg-brand px-5 font-semibold text-brand-foreground shadow-[0_8px_24px_-6px_var(--glass-shadow),inset_0_1px_0_rgb(255_255_255/0.25)] outline-none focus-visible:ring-2 focus-visible:ring-ring/70"
    >
      <Check className="size-6" strokeWidth={2.5} aria-hidden />
      <span>Bounce</span>
    </motion.button>
  );
}

function RestoreButton({ tracker }: { tracker: Tracker }) {
  return (
    <div className="flex h-[var(--dock-height)] flex-1 shrink-0 p-1">
      <motion.button
        type="button"
        onClick={() => {
          haptics.success();
          restoreTracker(tracker.id);
        }}
        whileTap={{ scale: 0.96 }}
        transition={springs.snappy}
        className="flex flex-1 items-center justify-center gap-2 rounded-[calc(var(--dock-radius)-0.25rem)] font-medium outline-none transition-colors hover:bg-foreground/[0.05] focus-visible:ring-2 focus-visible:ring-ring/70"
      >
        <Undo2 className="size-5" aria-hidden />
        Restore
      </motion.button>
    </div>
  );
}

function PanelContent({
  tracker,
  panel,
  onPanel,
}: {
  tracker: Tracker;
  panel: DockPanel;
  onPanel: (panel: DockPanel | null) => void;
}) {
  const today = useToday();
  const completions = useCompletions().byTracker.get(tracker.id) ?? none;
  switch (panel.kind) {
    case 'tags':
      return <TagsPanel tracker={tracker} />;
    case 'reminders':
      return (
        <RemindersPanel
          tracker={tracker}
          completions={completions}
          dueOn={trackerState(tracker, completions, today).dueOn}
          request={panel.request}
          onRequest={(request) => onPanel({ kind: 'reminders', request })}
          onDone={() => onPanel(null)}
        />
      );
    case 'entry':
      return <EntryPanel request={panel.request} today={today} onClose={() => onPanel(null)} />;
    case 'section':
      return (
        <SectionPanel
          tracker={tracker}
          section={panel.section}
          today={today}
          onClose={() => onPanel(null)}
        />
      );
  }
}

/** One group of the tracker's fields; Timing & Severity's has its explainer a tap away. */
function SectionPanel({
  tracker,
  section,
  today,
  onClose,
}: {
  tracker: Tracker;
  section: TrackerSection;
  today: CalendarDate;
  onClose: () => void;
}) {
  const [help, setHelp] = useState(false);
  return (
    <div className="flex flex-col gap-3">
      <PanelHeading
        title={SECTION_NAMES[section]}
        after={section === 'timing' && <TimingHelpToggle shown={help} onChange={setHelp} />}
      />
      <TrackerSectionForm
        tracker={tracker}
        section={section}
        today={today}
        help={help}
        onHelpChange={setHelp}
        onClose={onClose}
      />
    </div>
  );
}

/** The primary tag by its color and the others from the tree, each saved as it is picked. */
function TagsPanel({ tracker }: { tracker: Tracker }) {
  const { tagIds } = useTrackerTagIds(tracker.id);
  return (
    <div className="flex flex-col gap-4 pb-2">
      <PanelHeading title="Tags" />
      <TagFields
        primaryTagId={tracker.primaryTagId}
        secondaryTagIds={tagIds}
        onPrimaryChange={(id) => setPrimaryTag(tracker.id, id)}
        onSecondaryChange={(id, present) => setSecondaryTag(tracker.id, id, present)}
      />
    </div>
  );
}

/** Log past date, or an entry's correction, with Undo in a toast for what it did. */
function EntryPanel({
  request,
  today,
  onClose,
}: {
  request: CompletionRequest;
  today: CalendarDate;
  onClose: () => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      <PanelHeading title={panelTitle({ kind: 'entry', request })} />
      <CompletionForm
        key={request.kind === 'log' ? request.trackerId : request.completionId}
        request={request}
        onClose={onClose}
        onLogged={(id, on) =>
          toast(`Logged ${shortDate(on, today)}.`, {
            action: { label: 'Undo', onClick: () => removeCompletion(id) },
          })
        }
        onRemoved={(removal: Removal) =>
          toast(`Removed the entry for ${shortDate(removal.completion.completedOn, today)}.`, {
            action: { label: 'Undo', onClick: () => restoreCompletion(removal) },
          })
        }
      />
    </div>
  );
}
