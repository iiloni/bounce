import { useNavigate, useRouterState } from '@tanstack/react-router';
import { z } from 'zod';
import { ManagementSurface } from '@/components/ManagementSurface/ManagementSurface';
import { Button } from '@/components/ui/button';
import { getServerUrl } from '@/lib/serverUrl';
import { UPDATE_SETTINGS_PATH } from '@/lib/settings';
import { usePersistentState } from '@/lib/storage';
import { useSyncStatus } from '@/lib/syncStatus';
import { useAndroidUpdateAvailable, useUpdates } from '@/lib/updates';
import { useUpdateReloadBlocked } from '@/lib/useUpdateReloadBlocked';

/** The server and version whose prompt was put off, so a relaunch does not ask again. */
const DISMISSED_KEY = 'bounce-update-prompt';

/**
 * Offers the Android app the server's newer release, which Settings › Update installs. One the
 * server requires is `SessionNotice`'s to say, as `WebUpdatePrompt` leaves it for a browser.
 */
export function AppUpdatePrompt() {
  const available = useAndroidUpdateAvailable();
  const { server } = useUpdates();
  const { incompatibility } = useSyncStatus();
  const blocked = useUpdateReloadBlocked();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const [dismissed, setDismissed] = usePersistentState(DISMISSED_KEY, z.string().nullable(), null);
  const target = `${getServerUrl()} ${server?.version ?? ''}`;
  const dismiss = () => setDismissed(target);
  return (
    <ManagementSurface
      open={
        available &&
        dismissed !== target &&
        !incompatibility &&
        !blocked &&
        pathname !== UPDATE_SETTINGS_PATH
      }
      title="App update available"
      onClose={dismiss}
    >
      <p className="mb-5 text-muted-foreground text-sm">
        Your server runs Bounce {server?.version}. Update this app to match it. Your changes stay on
        this device.
      </p>
      <div className="flex justify-end gap-2 pb-1">
        <Button variant="ghost" onClick={dismiss}>
          Later
        </Button>
        <Button
          onClick={() => {
            dismiss();
            void navigate({ to: UPDATE_SETTINGS_PATH });
          }}
        >
          Go to Update
        </Button>
      </div>
    </ManagementSurface>
  );
}
