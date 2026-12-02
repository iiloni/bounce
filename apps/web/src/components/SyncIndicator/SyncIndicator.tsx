import { useSyncStatus } from '@/lib/syncStatus';

/** Says why changes are not reaching the server, and nothing when they are. */
export function SyncIndicator() {
  const { pending, offline, signedOut, incompatibility, sharedTab } = useSyncStatus();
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
  return (
    <span data-sync-indicator="" className="rounded-full bg-secondary px-2.5 py-0.5 text-xs">
      <span role="status">
        {label}
        {pending > 0 && (signedOut || offline || incompatibility) ? ` · ${pending} unsaved` : ''}
      </span>
    </span>
  );
}
