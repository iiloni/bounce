import type { ReminderTimes } from '@bounce/shared';
import { Clock } from 'lucide-react';
import { useState } from 'react';
import { ManagementSurface } from '@/components/ManagementSurface/ManagementSurface';
import { SettingsRow, SettingsSection } from '@/components/SettingsSection/SettingsSection';
import { SnoozePicker } from '@/components/SnoozePicker/SnoozePicker';
import { TimePicker } from '@/components/TimePicker/TimePicker';
import { Button } from '@/components/ui/button';
import { formatTimeOfDay, useHour12 } from '@/lib/clock';
import { haptics } from '@/lib/haptics';
import { QUICK_TIMES, quickTimes } from '@/lib/reminderText';
import {
  setReminderTimes,
  setSnoozeMinutes,
  snoozeMinutesOf,
  useUserSettings,
} from '@/lib/userSettings';

/**
 * The user's reminder preferences, which go with the account to every device: how long Snooze
 * puts a reminder off, and the times Morning, Afternoon and Evening stand for when one is set.
 */
export function ReminderSettings() {
  // Redraws the times when the clock setting changes.
  useHour12();
  const settings = useUserSettings();
  const times = quickTimes(settings.reminderTimes);
  const [editing, setEditing] = useState<keyof ReminderTimes | null>(null);
  const label = QUICK_TIMES.find(({ key }) => key === editing)?.label;

  return (
    <>
      <SettingsSection
        title="Snooze"
        description="How long Snooze puts a reminder off, on every device you use Bounce on."
      >
        <SnoozePicker value={snoozeMinutesOf(settings.snoozeMinutes)} onChange={setSnoozeMinutes} />
      </SettingsSection>
      <SettingsSection
        title="Quick times"
        description="The times a reminder offers, on every device you use Bounce on."
      >
        {QUICK_TIMES.map(({ key, label }) => (
          <SettingsRow key={key} icon={Clock} label={label}>
            <Button
              variant="ghost"
              aria-label={`${label} time: ${formatTimeOfDay(times[key])}`}
              className="h-11 min-w-24 rounded-xl bg-foreground/[0.06] font-medium text-base tabular-nums hover:bg-foreground/[0.1]"
              onClick={() => {
                haptics.selection();
                setEditing(key);
              }}
            >
              {formatTimeOfDay(times[key])}
            </Button>
          </SettingsRow>
        ))}
      </SettingsSection>
      <ManagementSurface
        open={editing !== null}
        title={`${label ?? ''} time`}
        onClose={() => setEditing(null)}
      >
        {editing && (
          <QuickTimeForm
            key={editing}
            value={times[editing]}
            onSave={(time) => {
              if (time !== times[editing]) setReminderTimes({ ...times, [editing]: time });
              setEditing(null);
            }}
          />
        )}
      </ManagementSurface>
    </>
  );
}

/**
 * One quick time on the reminder's dial. Saved once, rather than on every time the hand passes
 * through: each would be a write.
 */
function QuickTimeForm({ value, onSave }: { value: string; onSave: (time: string) => void }) {
  const [draft, setDraft] = useState(value);
  return (
    <form
      className="flex flex-col gap-4 pb-1"
      onSubmit={(event) => {
        event.preventDefault();
        haptics.success();
        onSave(draft);
      }}
    >
      <TimePicker value={draft} onChange={setDraft} />
      <Button type="submit" className="h-11">
        Save
      </Button>
    </form>
  );
}
