import { Capacitor } from '@capacitor/core';
import { useNavigate, useRouterState } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { endExpiredSession } from '@/lib/auth';
import { checkCompatibility } from '@/lib/compatibility';
import { prepareToLeavePage, StayError } from '@/lib/leavePage';
import { UPDATE_SETTINGS_PATH } from '@/lib/settings';
import { useSyncStatus } from '@/lib/syncStatus';
import { reloadForWebUpdate, useWebUpdates } from '@/lib/webUpdates';

/** Says why the server turns this page's requests down, with what to do about it. */
export function SessionNotice() {
  const { signedOut, incompatibility } = useSyncStatus();
  if (incompatibility) {
    const outdated = incompatibility === 'client-too-old';
    // Finding the version to install needs a session, unlike a browser's reload.
    if (outdated && signedOut && Capacitor.isNativePlatform())
      return (
        <SignInNotice text="This app is older than the Bounce server, and your session has ended. Sign in again to find the update. Your changes stay on this device." />
      );
    return Capacitor.isNativePlatform() ? (
      <AppUpdateNotice outdated={outdated} />
    ) : (
      <UpdateNotice outdated={outdated} />
    );
  }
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

/**
 * The Android app brings its own files, so loading it again changes nothing: Settings › Update
 * installs the server's version.
 */
function AppUpdateNotice({ outdated }: { outdated: boolean }) {
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const navigate = useNavigate();
  const onUpdatePage = useRouterState({
    select: (state) => state.location.pathname === UPDATE_SETTINGS_PATH,
  });

  async function check() {
    setChecking(true);
    setError(null);
    try {
      await checkCompatibility(true);
    } catch {
      setError('Could not reach the Bounce server. Check your connection and try again.');
    } finally {
      setChecking(false);
    }
  }

  return (
    <Notice
      text={
        outdated
          ? 'This app is older than the Bounce server. Install a newer version. Your changes stay on this device until then.'
          : 'This app is newer than the Bounce server. Update the server. Your changes stay on this device until then.'
      }
      error={error}
      {...(outdated && !onUpdatePage
        ? {
            action: 'Open Update',
            busy: false,
            onAction: () => void navigate({ to: UPDATE_SETTINGS_PATH }),
          }
        : { action: 'Check again', busy: checking, onAction: () => void check() })}
    />
  );
}

function SignInNotice({ text = 'Your session has ended.' }: { text?: string }) {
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
      await endExpiredSession();
    } catch (reason) {
      setLeaving(false);
      setError(
        reason instanceof StayError
          ? reason.message
          : 'Changes are still being saved on this device. Try again in a moment.',
      );
    }
  }

  return (
    <Notice
      text={text}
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
