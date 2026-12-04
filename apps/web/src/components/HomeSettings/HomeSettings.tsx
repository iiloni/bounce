import { deviceTimeZone, timeZoneOffset } from '@bounce/shared';
import { Globe, LocateFixed } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { ManagementSurface } from '@/components/ManagementSurface/ManagementSurface';
import { SettingsRow, SettingsSection } from '@/components/SettingsSection/SettingsSection';
import { TagManager } from '@/components/TagManager/TagManager';
import { TimeZonePicker } from '@/components/TimeZonePicker/TimeZonePicker';
import { Button } from '@/components/ui/button';
import { useHome } from '@/lib/collections';
import { haptics } from '@/lib/haptics';
import { setHomeTimeZone } from '@/lib/homes';

const zoneName = (zone: string) => zone.replaceAll('_', ' ');

function zoneLabel(zone: string, at: Date) {
  const offset = timeZoneOffset(zone, at);
  return offset ? `${zoneName(zone)} (${offset})` : zoneName(zone);
}

/**
 * The home's own settings: the time zone its days are counted in, and its tags. Tags do not
 * wait for the home's row, so they can be managed on a device that has not had it yet.
 */
export function HomeSettings() {
  return (
    <div className="flex flex-col gap-6">
      <TimeZoneSettings />
      <TagManager />
    </div>
  );
}

/** Changing the zone changes what is due today at once, everywhere, and when reminders ring. */
function TimeZoneSettings() {
  const { home, isLoading } = useHome();
  const [picking, setPicking] = useState(false);
  // Offsets are read once per visit: they change only with daylight saving.
  const [now] = useState(() => new Date());
  if (!home) {
    return isLoading ? null : (
      <p role="status" className="px-1 text-muted-foreground text-sm">
        Your home has not reached this device yet. Connect to the server to load it.
      </p>
    );
  }
  const device = deviceTimeZone();

  function choose(zone: string) {
    setPicking(false);
    if (!home || zone === home.timeZone) return;
    try {
      setHomeTimeZone(zone);
    } catch {
      // `write` has said why.
      return;
    }
    haptics.success();
    toast.success(`Time zone set to ${zoneName(zone)}`);
  }

  return (
    <SettingsSection
      title="Time zone"
      description="Days start at midnight here: what is due today, and when reminders ring. Dates already logged stay as they are."
    >
      <SettingsRow icon={Globe} label="Home time zone" description={zoneLabel(home.timeZone, now)}>
        <Button variant="outline" className="h-11 rounded-full" onClick={() => setPicking(true)}>
          Change
        </Button>
      </SettingsRow>
      {device && device !== home.timeZone && (
        <SettingsRow icon={LocateFixed} label="This device" description={zoneLabel(device, now)}>
          <Button
            variant="outline"
            className="h-11 rounded-full"
            aria-label="Use this device’s time zone"
            onClick={() => choose(device)}
          >
            Use
          </Button>
        </SettingsRow>
      )}
      <ManagementSurface open={picking} title="Home time zone" onClose={() => setPicking(false)}>
        <TimeZonePicker
          value={home.timeZone}
          at={now}
          onChange={choose}
          className="max-h-[min(28rem,60dvh)] pb-1"
        />
      </ManagementSurface>
    </SettingsSection>
  );
}
