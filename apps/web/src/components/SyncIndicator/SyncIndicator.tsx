import { CloudOff, RefreshCw } from 'lucide-react';
import { Hint } from '@/components/Hint/Hint';
import { useSyncStatus } from '@/lib/syncStatus';

/**
 * Says why changes are not reaching the server, and nothing when they are. `compact` is the
 * collapsed rail's: an icon in the rail's column, which names the status beside it on hover
 * and to a screen reader.
 */
export function SyncIndicator({ compact = false }: { compact?: boolean }) {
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
  const text = `${label}${
    pending > 0 && (signedOut || offline || incompatibility) ? ` · ${pending} unsaved` : ''
  }`;
  if (compact) {
    const Icon = label === 'Saving…' ? RefreshCw : CloudOff;
    return (
      <Hint label={text} side="right">
        <span
          data-sync-indicator=""
          className="flex size-10 items-center justify-center rounded-full bg-secondary"
        >
          <Icon className="size-4" aria-hidden />
          <span role="status" className="sr-only">
            {text}
          </span>
        </span>
      </Hint>
    );
  }
  return (
    <span data-sync-indicator="" className="rounded-full bg-secondary px-2.5 py-0.5 text-xs">
      <span role="status">{text}</span>
    </span>
  );
}
