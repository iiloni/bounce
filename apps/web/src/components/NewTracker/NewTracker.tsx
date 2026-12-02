import { dateInZone, FIRST_CALENDAR_DATE, type TrackerSchedule } from '@bounce/shared';
import { type FormEvent, type ReactNode, type RefObject, useEffect, useRef, useState } from 'react';
import { ManagementSurface } from '@/components/ManagementSurface/ManagementSurface';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useHome } from '@/lib/collections';
import { newTrackerOpen } from '@/lib/dockState';
import { haptics } from '@/lib/haptics';
import { createTracker } from '@/lib/trackers';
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

/**
 * The new tracker form, which the dock's and the rail's create buttons open over any page: a
 * sheet on a phone, a centred dialog on a desktop. A stand-in with a name, a schedule and Last
 * Done, until the full form lands.
 */
export function NewTracker() {
  const open = newTrackerOpen.use();
  const name = useRef<HTMLInputElement>(null);
  const close = () => newTrackerOpen.set(false);
  return (
    <ManagementSurface open={open} title="New tracker" onClose={close} initialFocusRef={name}>
      <NewTrackerForm nameRef={name} onCreated={close} />
    </ManagementSurface>
  );
}

function NewTrackerForm({
  nameRef,
  onCreated,
}: {
  nameRef: RefObject<HTMLInputElement | null>;
  onCreated: () => void;
}) {
  const { home } = useHome();
  const today = dateInZone(
    new Date(),
    home?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
  );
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
    haptics.success();
    setName('');
    setLastDone('');
    onCreated();
  }

  return (
    <form onSubmit={create} className="flex flex-col gap-3 pb-1">
      <Field label="Name">
        <Input
          ref={nameRef}
          value={name}
          maxLength={200}
          enterKeyHint="done"
          onChange={(event) => setName(event.target.value)}
        />
      </Field>
      <div className="flex gap-2">
        <Field label="Due">
          <select
            value={repeat}
            className="h-11 w-full rounded-md border border-input bg-background px-2 text-foreground"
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
      <Button type="submit" className="h-11">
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
