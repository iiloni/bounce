import { useNavigate, useRouterState } from '@tanstack/react-router';
import { useEffect } from 'react';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { haptics } from '@/lib/haptics';
import { getServerUrl } from '@/lib/serverUrl';
import { UPDATE_SETTINGS_PATH } from '@/lib/settings';
import { usePersistentState } from '@/lib/storage';
import { useSyncStatus } from '@/lib/syncStatus';
import { useAndroidUpdateAvailable, useUpdates } from '@/lib/updates';
import { useUpdateReloadBlocked } from '@/lib/useUpdateReloadBlocked';

/** Where a dismissal was kept before it was scoped to the installed app. */
const UNSCOPED_DISMISSAL_KEY = 'bounce-update-prompt';

/**
 * Offers the Android app the server's newer release, or says the server requires one, which
 * Settings › Update installs. Once a required update is put off, the header's sync label and
 * Settings › Update go on saying so.
 */
export function AppUpdatePrompt() {
  const { incompatibility } = useSyncStatus();
  const blocked = useUpdateReloadBlocked();
  const required = incompatibility === 'client-too-old';
  const available = useAndroidUpdateAvailable();
  const { app, server } = useUpdates();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  // Scoped to the installed app, so a new install or another server asks afresh.
  const [dismissed, setDismissed] = usePersistentState(
    `bounce-update-prompt:${getServerUrl()}:${app?.channel ?? ''}:${app?.version ?? ''}`,
    z.string().nullable(),
    null,
  );
  // A newly required update must be explained even if this version was put off as optional.
  const target = `${required ? 'required:' : ''}${server?.version ?? ''}`;
  const dismiss = () => setDismissed(target);
  useEffect(() => {
    try {
      localStorage.removeItem(UNSCOPED_DISMISSAL_KEY);
    } catch {
      // Storage that refuses is storage that holds nothing to forget.
    }
  }, []);
  return (
    <Dialog
      open={
        (available || (required && Boolean(app))) &&
        dismissed !== target &&
        pathname !== UPDATE_SETTINGS_PATH &&
        !blocked
      }
      onOpenChange={(open) => {
        if (!open) dismiss();
      }}
    >
      <DialogContent>
        <DialogTitle>{required ? 'Update required to sync' : 'App update available'}</DialogTitle>
        <DialogDescription>
          {required
            ? 'Update your Android app to resume syncing. Your trackers and queued changes stay on this device.'
            : `Your server is running Bounce ${server?.version}. Update your Android app to match it.`}
        </DialogDescription>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" onClick={dismiss}>
            {required ? 'Keep working offline' : 'Later'}
          </Button>
          <Button
            onClick={() => {
              haptics.selection();
              dismiss();
              void navigate({ to: UPDATE_SETTINGS_PATH });
            }}
          >
            Go to Update
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
