import type { CalendarDate, Completion, Reminder, Tracker } from '@bounce/shared';
import { Capacitor } from '@capacitor/core';
import { BellOff, BellPlus, ChevronLeft } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { toast } from 'sonner';
import { ReminderChip } from '@/components/ReminderChip/ReminderChip';
import { ReminderPanel } from '@/components/ReminderPanel/ReminderPanel';
import { VIEW_CARD, VIEW_HEADING } from '@/components/TrackerDetail/viewSection';
import { Button } from '@/components/ui/button';
import { useMinute, useToday } from '@/lib/clock';
import { useHome } from '@/lib/collections';
import { haptics } from '@/lib/haptics';
import { enablePush, type PushState, usePushState } from '@/lib/push';
import { restoreReminder, useTrackerReminders } from '@/lib/reminders';
import { cn } from '@/lib/utils';

/** Why this device will not ring, for each state it cannot, while the user has reminders. */
const QUIET: Partial<Record<PushState, string>> = {
  off: 'Notifications are off on this device.',
  blocked:
    "Notifications are blocked here. Allow them in your browser's site settings to hear reminders on this device.",
  'needs-install':
    'On iPhone or iPad, add Bounce to your Home Screen and open it from there to hear reminders.',
  unsupported: 'This device does not show notifications. Reminders ring where you turned them on.',
};

/** The Android app's own words, where they differ. */
const PHONE_QUIET: Partial<Record<PushState, string>> = {
  blocked:
    "Notifications are blocked here. Allow them in Android's settings to hear reminders on this phone.",
};

/** Which reminder the panel shows: a new one, or one already set. Null lists them. */
export type ReminderRequest = { kind: 'new' } | { kind: 'edit'; reminderId: string } | null;

interface Props {
  tracker: Tracker;
  completions: readonly Completion[];
  dueOn: CalendarDate | null;
}

/** What every reminder here is read against. Null until the home's zone is known. */
function useReminderContext({ tracker, completions }: Props) {
  const { home } = useHome();
  const zone = home?.timeZone ?? 'UTC';
  const today = useToday(zone);
  const now = new Date(useMinute());
  return home ? { tracker, completions, zone, today, now } : null;
}

/**
 * A tracker's reminders in its view: each one, what it is set to and when it rings next, quietly
 * under its details, and what keeps this device from ringing. A tap opens it in the view's dock
 * (`RemindersPanel`). With none set, nothing is shown: the dock's bell sets the first.
 */
export function TrackerReminders({
  onOpen,
  ...props
}: Props & { onOpen: (reminderId: string) => void }) {
  const context = useReminderContext(props);
  const { reminders } = useTrackerReminders(props.tracker.id);
  if (!context || reminders.length === 0) return null;
  return (
    <section aria-label="Tracker reminders" className={cn(VIEW_CARD, 'flex flex-col gap-2')}>
      <h2 className={cn(VIEW_HEADING, 'flex min-h-11 items-center')}>Reminders</h2>
      <ul className="flex flex-col gap-2">
        {reminders.map((reminder) => (
          <li key={reminder.id}>
            <ReminderChip
              {...context}
              reminder={reminder}
              dueOn={props.dueOn}
              onOpen={() => {
                haptics.selection();
                onOpen(reminder.id);
              }}
            />
          </li>
        ))}
      </ul>
      <QuietNotice />
    </section>
  );
}

/** Says, under the reminders, when this device will not ring, and turns it on where it can. */
function QuietNotice() {
  const push = usePushState();
  const [turningOn, setTurningOn] = useState(false);
  const quiet =
    push === null
      ? undefined
      : ((Capacitor.isNativePlatform() ? PHONE_QUIET[push] : undefined) ?? QUIET[push]);
  if (!quiet || turningOn) return null;

  async function turnOn() {
    haptics.toggle();
    setTurningOn(true);
    try {
      await enablePush();
    } catch (error) {
      toast.error('Notifications could not be turned on', {
        description: error instanceof Error ? error.message : undefined,
      });
    } finally {
      setTurningOn(false);
    }
  }

  return (
    <p className="flex items-center gap-2 text-muted-foreground text-xs">
      <BellOff className="size-3.5 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1">{quiet}</span>
      {push === 'off' && (
        <Button variant="ghost" className="h-11 shrink-0" onClick={turnOn}>
          Turn on
        </Button>
      )}
    </p>
  );
}

/** Offers a removed reminder back, for a moment. */
function removed(reminder: Reminder) {
  toast('Reminder removed.', {
    action: {
      label: 'Undo',
      onClick: () => {
        haptics.success();
        restoreReminder(reminder);
      },
    },
  });
}

/**
 * The reminders in the view's dock, as Catch's note dock grows its reminder: the tracker's
 * reminders to pick from and Add reminder, or the one picked, to set, change, snooze or remove.
 * None is set until the user sets it.
 */
export function RemindersPanel({
  request,
  onRequest,
  onDone,
  ...props
}: Props & {
  request: ReminderRequest;
  onRequest: (request: ReminderRequest) => void;
  /** Done with reminders: the panel folds away. */
  onDone: () => void;
}) {
  const context = useReminderContext(props);
  const { reminders } = useTrackerReminders(props.tracker.id);
  if (!context) return null;

  if (request !== null) {
    const reminder =
      request.kind === 'edit' ? reminders.find(({ id }) => id === request.reminderId) : undefined;
    return (
      <div className="flex flex-col gap-2">
        <PanelHeading
          title={request.kind === 'new' ? 'New reminder' : 'Reminder'}
          onBack={reminders.length > 0 ? () => onRequest(null) : undefined}
          backLabel="Back to reminders"
        />
        {request.kind === 'edit' && !reminder ? (
          <p className="pb-1 text-muted-foreground text-sm">This reminder is no longer set.</p>
        ) : (
          <ReminderPanel
            key={reminder?.id ?? 'new'}
            {...context}
            reminder={reminder ?? null}
            onDone={onDone}
            onRemoved={removed}
          />
        )}
      </div>
    );
  }

  if (reminders.length === 0) {
    return (
      <div className="flex flex-col gap-2">
        <PanelHeading title="New reminder" />
        <ReminderPanel key="new" {...context} reminder={null} onDone={onDone} />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <PanelHeading title="Reminders" />
      <ul className="flex flex-col gap-2">
        {reminders.map((reminder) => (
          <li key={reminder.id}>
            <ReminderChip
              {...context}
              reminder={reminder}
              dueOn={props.dueOn}
              onOpen={() => {
                haptics.selection();
                onRequest({ kind: 'edit', reminderId: reminder.id });
              }}
            />
          </li>
        ))}
      </ul>
      <Button
        variant="outline"
        className="h-11"
        onClick={() => {
          haptics.selection();
          onRequest({ kind: 'new' });
        }}
      >
        <BellPlus aria-hidden />
        Add reminder
      </Button>
      <QuietNotice />
    </div>
  );
}

/** A panel's title, with a way back to the list it came from. */
export function PanelHeading({
  title,
  onBack,
  backLabel = 'Back',
  after,
}: {
  title: string;
  onBack?: () => void;
  backLabel?: string;
  /** At the end of the line, such as a help toggle. */
  after?: ReactNode;
}) {
  return (
    // It stays at the top of a panel that scrolls, with the panel's Close in its corner beside it,
    // and what scrolls passes beneath both.
    <div className="sticky -top-3 z-[1] -mx-4 -mt-3 flex min-h-11 items-center gap-1 pt-3 pr-16 pl-4 transition-[background-color,backdrop-filter] duration-200 in-data-scrolled:bg-[var(--glass-thick)] in-data-scrolled:backdrop-blur-[32px]">
      {onBack && (
        <Button
          variant="ghost"
          size="icon"
          aria-label={backLabel}
          className="-ml-2 size-11 rounded-full"
          onClick={() => {
            haptics.selection();
            onBack();
          }}
        >
          <ChevronLeft aria-hidden />
        </Button>
      )}
      <h2 className="min-w-0 flex-1 font-display font-semibold text-lg tracking-[-0.01em]">
        {title}
      </h2>
      {after}
    </div>
  );
}
