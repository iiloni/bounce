import { createFileRoute, Navigate, Outlet } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { authClient } from '@/lib/auth';
import { DEFAULT_SETTINGS_PATH, hasAdminRole } from '@/lib/settings';

export const Route = createFileRoute('/_app/settings/admin')({ component: AdminSettings });

const RETRY_MS = 3000;

/**
 * Admin pages open once the session says this account is the admin. A failed refetch keeps
 * the last session it had, so an admin stays put through a dropped connection; without any
 * session yet (offline from the start, or during a restore) the page says so rather than leaving.
 * The session is fetched again by itself once the device is back online, but not once the server
 * is, so the page asks. A refused session is not a connection problem, and leaves.
 */
function AdminSettings() {
  const { data, error, isPending, refetch } = authClient.useSession();
  const failure = error && !data && error.status !== 401 ? error : null;
  // Kept while it asks again, so that the message does not blink.
  const [unreachable, setUnreachable] = useState(false);
  useEffect(() => {
    if (!isPending) setUnreachable(failure !== null);
  }, [isPending, failure]);
  useEffect(() => {
    // A connection that dropped has no status, as while the server restarts.
    if (!failure || (failure.status >= 400 && failure.status < 500)) return;
    const timer = window.setTimeout(() => void refetch(), RETRY_MS);
    return () => window.clearTimeout(timer);
  }, [failure, refetch]);
  if (hasAdminRole(data?.user)) return <Outlet />;
  if (isPending && !unreachable) return null;
  if (failure || isPending)
    return (
      <p role="status" className="px-1 text-muted-foreground text-sm">
        Connect to the server to open the admin pages.
      </p>
    );
  return <Navigate to={DEFAULT_SETTINGS_PATH} replace />;
}
