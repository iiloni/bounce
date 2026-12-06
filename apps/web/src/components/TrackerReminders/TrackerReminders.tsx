import type { CalendarDate, Completion, Reminder, Tracker } from '@bounce/shared';
import { BellOff, BellPlus } from 'lucide-react';
import { useId, useState } from 'react';
import { toast } from 'sonner';
import { ReminderChip } from '@/components/ReminderChip/ReminderChip';
import { type ReminderRequest, ReminderSheet } from '@/components/ReminderPanel/ReminderPanel';
import { Button } from '@/components/ui/button';
import { useMinute, useToday } from '@/lib/clock';
import { useHome } from '@/lib/collections';
import { haptics } from '@/lib/haptics';
import { enablePush, type PushState, usePushState } from '@/lib/push';
import { restoreReminder, useTrackerReminders } from '@/lib/reminders';

/** Why this device will not ring, for each state it cannot, while the user has reminders. */
const QUIET: Partial<Record<PushState, string>> = {
  off: 'Notifications are off on this device.',
  blocked:
    "Notifications are blocked here. Allow them in your browser's site settings to hear reminders on this device.",
  'needs-install':
    'On iPhone or iPad, add Bounce to your Home Screen and open it from there to hear reminders.',
  unsupported: 'This device does not show notifications. Reminders ring where you turned them on.',
};

interface Props {
  tracker: Tracker;
  completions: readonly Completion[];
  dueOn: CalendarDate | null;
}

/**
 * A tracker's reminders in its detail: each one, what it is set to and when it rings next, a
 * way to add another, and a sheet to change, snooze or remove one. None is set until the user
 * sets it.
 */
export function TrackerReminders(props: Props) {
  const { home } = useHome();
  // Every time here is the home's: nothing is shown or set before its zone is known.
  return home ? <Reminders {...props} zone={home.timeZone} /> : null;
}

function Reminders({ tracker, completions, dueOn, zone }: Props & { zone: string }) {
  const today = useToday(zone);
  const now = new Date(useMinute());
  const { reminders } = useTrackerReminders(tracker.id);
  const push = usePushState();
  const heading = useId();
  const [request, setRequest] = useState<ReminderRequest | null>(null);
  const [removed, setRemoved] = useState<Reminder | null>(null);
  const [turningOn, setTurningOn] = useState(false);
  const context = { tracker, completions, zone, today, now };

  function add() {
    haptics.selection();
    setRemoved(null);
    setRequest({ kind: 'new' });
  }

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

  const sheet = (
    <ReminderSheet
      {...context}
      request={request}
      reminders={reminders}
      onClose={() => setRequest(null)}
      onRemoved={setRemoved}
    />
  );
  // Undo in the detail rather than a toast: a sheet on a phone is modal, and a toast outside it
  // could be neither read nor reached.
  const undo = removed && (
    <div className="flex min-h-11 items-center gap-2 rounded-xl bg-foreground/[0.05] pl-3 text-sm">
      <p className="min-w-0 flex-1">Reminder removed.</p>
      <Button
        variant="ghost"
        onClick={() => {
          haptics.success();
          restoreReminder(removed);
          setRemoved(null);
        }}
      >
        Undo
      </Button>
    </div>
  );

  if (reminders.length === 0) {
    return (
      <div className="flex flex-col gap-2">
        <Button variant="outline" className="self-start" onClick={add}>
          <BellPlus aria-hidden />
          Add reminder
        </Button>
        <div aria-live="polite" className="empty:hidden">
          {undo}
        </div>
        {sheet}
      </div>
    );
  }

  const quiet = push === null ? undefined : QUIET[push];
  return (
    <section aria-labelledby={heading} className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <h3 id={heading} className="flex-1 font-semibold text-base">
          Reminders
        </h3>
        <Button variant="outline" className="h-11" onClick={add}>
          <BellPlus aria-hidden />
          Add
        </Button>
      </div>
      <div aria-live="polite" className="empty:hidden">
        {undo}
      </div>
      <ul className="flex flex-col gap-2">
        {reminders.map((reminder) => (
          <li key={reminder.id}>
            <ReminderChip
              {...context}
              reminder={reminder}
              dueOn={dueOn}
              onOpen={() => {
                haptics.selection();
                setRemoved(null);
                setRequest({ kind: 'edit', reminderId: reminder.id });
              }}
            />
          </li>
        ))}
      </ul>
      {quiet && !turningOn && (
        <p className="flex items-center gap-2 text-muted-foreground text-xs">
          <BellOff className="size-3.5 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1">{quiet}</span>
          {push === 'off' && (
            <Button variant="ghost" className="h-11 shrink-0" onClick={turnOn}>
              Turn on
            </Button>
          )}
        </p>
      )}
      {sheet}
    </section>
  );
}
