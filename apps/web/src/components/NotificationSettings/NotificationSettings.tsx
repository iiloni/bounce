import { Bell, BellRing } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { SettingsRow, SettingsSection } from '@/components/SettingsSection/SettingsSection';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { haptics } from '@/lib/haptics';
import {
  disablePush,
  enablePush,
  type PushState,
  refreshPushState,
  sendTestPush,
  usePushState,
} from '@/lib/push';

/** What the user can do to have notifications here, for the states where they cannot yet. */
const HELP: Partial<Record<PushState, string>> = {
  'needs-install':
    'On iPhone or iPad, use Share to add Bounce to your Home Screen. Open Bounce from there to turn on notifications.',
  blocked:
    "Notifications are blocked. Allow them in your browser's site settings, then turn them on here.",
};

const message = (error: unknown) =>
  error instanceof Error && error.message ? error.message : 'Try again in a moment.';

/**
 * Whether this device shows notifications, for every account signed in on it, and a test.
 * Nothing shows where it never could: a browser without push, or a page without a service
 * worker.
 */
export function NotificationSettings() {
  const state = usePushState();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void refreshPushState();
    // Notifications allowed in the browser's settings meanwhile can be turned on at once.
    const refresh = () => {
      if (document.visibilityState === 'visible') void refreshPushState();
    };
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, []);

  if (state === null || state === 'unsupported') return null;
  const help = HELP[state];

  async function toggle(on: boolean) {
    haptics.toggle();
    setBusy(true);
    try {
      if (on) await enablePush();
      else await disablePush();
    } catch (error) {
      toast.error(`Notifications could not be turned ${on ? 'on' : 'off'}`, {
        description: message(error),
      });
      await refreshPushState();
    } finally {
      setBusy(false);
    }
  }

  async function test() {
    setBusy(true);
    try {
      await sendTestPush();
      toast('Test notification sent');
    } catch (error) {
      toast.error('The test notification was not sent', { description: message(error) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <SettingsSection
      title="Notifications on this device"
      description={help ?? 'They are on or off for every account signed in here.'}
    >
      {help ? (
        <SettingsRow icon={Bell} label="Notifications" description="Off" />
      ) : (
        <SettingsRow icon={Bell} label="Notifications">
          <Switch
            aria-label="Notifications"
            checked={state === 'on'}
            disabled={busy}
            onCheckedChange={toggle}
          />
        </SettingsRow>
      )}
      {state === 'on' && (
        <SettingsRow icon={BellRing} label="Test notification">
          <Button variant="secondary" className="h-11 rounded-full" disabled={busy} onClick={test}>
            Send
          </Button>
        </SettingsRow>
      )}
    </SettingsSection>
  );
}
