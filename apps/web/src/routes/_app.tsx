import { createFileRoute, redirect } from '@tanstack/react-router';
import { useEffect } from 'react';
import { toast } from 'sonner';
import { AppShell } from '@/components/AppShell/AppShell';
import { GpuWarmup } from '@/components/GpuWarmup/GpuWarmup';
import { openTrackerDetail } from '@/components/TrackerDetail/TrackerDetail';
import { arrivedBySwitching, followAccountChanges } from '@/lib/accounts';
import { getAuthToken, getSignedInUser } from '@/lib/auth';
import { answerAccountQueries, syncPush } from '@/lib/push';
import { needsServerUrl } from '@/lib/serverUrl';
import { followTrackerLinks } from '@/lib/trackerLinks';
import { watchUpdates } from '@/lib/updates';

export const Route = createFileRoute('/_app')({
  beforeLoad: ({ location }) => {
    if (needsServerUrl())
      throw redirect({ to: '/setup', search: { redirect: location.href }, hash: location.hash });
    if (!getAuthToken()) throw redirect({ to: '/login', search: { redirect: location.href } });
  },
  component: App,
});

function App() {
  // A tab whose account signs out elsewhere moves on to another (Throw's ADR 0016).
  useEffect(followAccountChanges, []);
  useEffect(watchUpdates, []);
  // A device with notifications on gives the server its subscription again at each launch.
  useEffect(() => void syncPush(), []);
  useEffect(answerAccountQueries, []);
  // A reminder's notification opens its tracker, with Bounce one tap away.
  useEffect(() => followTrackerLinks(openTrackerDetail), []);
  useEffect(() => {
    // The pages look much the same for every account, so a switch says whose they are now.
    const user = getSignedInUser();
    if (user && arrivedBySwitching()) toast(`Switched to ${user.name || user.email}`);
  }, []);
  return (
    <>
      <AppShell />
      <GpuWarmup />
    </>
  );
}
