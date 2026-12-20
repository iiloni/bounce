import { useEffect, useState } from 'react';
import { endExpiredSession } from '@/lib/auth';
import { prepareToLeavePage, StayError } from '@/lib/leavePage';
import { useSyncStatus } from '@/lib/syncStatus';

/** Says why changes are not reaching the server, and nothing when they are. */
export function SyncIndicator() {
  const { pending, offline, signedOut, incompatibility, sharedTab } = useSyncStatus();
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A notice belongs to the expiry it was about, not to a later one.
  // biome-ignore lint/correctness/useExhaustiveDependencies: resets whenever signedOut changes.
  useEffect(() => setError(null), [signedOut]);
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
  const label = signedOut
    ? 'Signed out'
    : incompatibility === 'client-too-old'
      ? 'Update the app to sync'
      : incompatibility === 'server-too-old'
        ? 'Update the server to sync'
        : offline
          ? sharedTab
            ? 'Offline · use the other tab'
            : 'Offline'
          : pending > 0
            ? 'Saving…'
            : null;
  if (!label) return null;
  const status = (
    <span role="status">
      {label}
      {pending > 0 && (signedOut || offline || incompatibility) ? ` · ${pending} unsaved` : ''}
    </span>
  );
  if (!signedOut)
    return (
      <span data-sync-indicator="" className="rounded-full bg-secondary px-2.5 py-0.5 text-xs">
        {status}
      </span>
    );
  return (
    <span data-sync-indicator="" className="relative text-xs">
      <span className="flex items-center gap-1 rounded-full bg-secondary py-0.5 pr-0.5 pl-2.5">
        {status}
        <button
          type="button"
          className="min-h-11 rounded-full px-2 font-medium text-brand underline-offset-2 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/60 disabled:opacity-60"
          disabled={leaving}
          onClick={() => void signInAgain()}
        >
          Sign in again
        </button>
      </span>
      {/* Beside the header's other controls, the reason hangs below rather than pushing them. */}
      {error && (
        <p
          role="alert"
          className="glass-thick absolute top-full right-0 z-10 mt-1 w-64 rounded-2xl p-3 text-sm"
        >
          {error}
        </p>
      )}
    </span>
  );
}
