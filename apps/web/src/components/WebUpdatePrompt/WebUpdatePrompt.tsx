import { useState } from 'react';
import { ManagementSurface } from '@/components/ManagementSurface/ManagementSurface';
import { Button } from '@/components/ui/button';
import { useSyncStatus } from '@/lib/syncStatus';
import { useUpdateReloadBlocked } from '@/lib/useUpdateReloadBlocked';
import { reloadForWebUpdate, useWebUpdates } from '@/lib/webUpdates';

/** Offers a newer web build. One the server requires is `SessionNotice`'s to say. */
export function WebUpdatePrompt() {
  const { target, reloading, error } = useWebUpdates();
  const { incompatibility } = useSyncStatus();
  const blocked = useUpdateReloadBlocked();
  const [dismissed, setDismissed] = useState<string | null>(null);
  const dismiss = () => {
    if (!reloading) setDismissed(target);
  };
  return (
    <ManagementSurface
      open={target !== null && target !== dismissed && !incompatibility && !blocked}
      title="App update available"
      onClose={dismiss}
    >
      <p className="mb-5 text-muted-foreground text-sm">
        A new version of Bounce is available. Reload to use it. Your changes stay on this device.
      </p>
      {error && (
        <p role="alert" className="mb-5 text-destructive text-sm">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2 pb-1">
        <Button variant="ghost" disabled={reloading} onClick={dismiss}>
          Later
        </Button>
        <Button disabled={reloading} onClick={() => void reloadForWebUpdate()}>
          {reloading ? 'Preparing update…' : 'Reload to update'}
        </Button>
      </div>
    </ManagementSurface>
  );
}
