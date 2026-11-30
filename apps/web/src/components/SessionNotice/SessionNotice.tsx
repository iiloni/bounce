import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { endExpiredSession } from '@/lib/auth';
import { DraftOpenError, prepareToLeavePage } from '@/lib/leavePage';
import { useSyncStatus } from '@/lib/syncStatus';
import { reloadForWebUpdate, useWebUpdates } from '@/lib/webUpdates';

/** Says why the server turns this page's requests down, with what to do about it. */
export function SessionNotice() {
  const { signedOut, incompatibility } = useSyncStatus();
  if (incompatibility) return <UpdateNotice outdated={incompatibility === 'client-too-old'} />;
  return signedOut ? <SignInNotice /> : null;
}

function UpdateNotice({ outdated }: { outdated: boolean }) {
  const { reloading, error } = useWebUpdates();
  return (
    <Notice
      text={
        outdated
          ? 'This page is older than the Bounce server. Reload to update it. Your changes stay on this device until then.'
          : 'This page is newer than the Bounce server. Update the server, then reload. Your changes stay on this device until then.'
      }
      error={error}
      action="Reload"
      busy={reloading}
      // A plain reload would open the same version from the cache.
      onAction={() => void reloadForWebUpdate()}
    />
  );
}

function SignInNotice() {
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A page restored from the back/forward cache comes back with the button still disabled.
  useEffect(() => {
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) setLeaving(false);
    };
    window.addEventListener('pageshow', restored);
    return () => window.removeEventListener('pageshow', restored);
  }, []);

  async function signInAgain() {
    setLeaving(true);
    setError(null);
    try {
      await prepareToLeavePage();
      endExpiredSession();
    } catch (reason) {
      setLeaving(false);
      setError(
        reason instanceof DraftOpenError
          ? reason.message
          : 'Changes are still being saved on this device. Try again in a moment.',
      );
    }
  }

  return (
    <Notice
      text="Your session has ended."
      error={error}
      action="Sign in again"
      busy={leaving}
      onAction={() => void signInAgain()}
    />
  );
}

function Notice({
  text,
  error,
  action,
  busy,
  onAction,
}: {
  text: string;
  error: string | null;
  action: string;
  busy: boolean;
  onAction: () => void;
}) {
  return (
    <div
      role="alert"
      className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-2xl bg-foreground/[0.05] p-4"
    >
      <div className="text-sm">
        <p>{text}</p>
        {error && <p className="text-destructive">{error}</p>}
      </div>
      <Button variant="outline" disabled={busy} onClick={onAction}>
        {action}
      </Button>
    </div>
  );
}
