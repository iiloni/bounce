import { useState } from 'react';
import { CategoryList } from '@/components/CategoryList/CategoryList';
import { TrackerList } from '@/components/TrackerList/TrackerList';
import { getSignedInUser } from '@/lib/auth';
import { useHome } from '@/lib/collections';
import { useLaunchScreenReady } from '@/lib/launchScreen';
import { useLocalRowsReady } from '@/lib/localRows';
import { useAwaitingSync } from '@/lib/syncStatus';

/** A stand-in for the home page: who is signed in, and their home’s zone, trackers and categories. */
export function HomeSummary() {
  const { home, isLoading } = useHome();
  const awaiting = useAwaitingSync(isLoading, home ? 1 : 0);
  // With them in place the rest of the page is too.
  useLaunchScreenReady(
    useLocalRowsReady('homes', 'trackers', 'completions', 'categories') && !awaiting,
  );
  const [user] = useState(getSignedInUser);
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2 px-1">
        <h1 className="font-bold font-display text-3xl tracking-tight">Home</h1>
        {user && (
          <p className="break-words text-muted-foreground">
            Signed in as {user.name || user.email}
          </p>
        )}
        {awaiting && (
          <p role="status" className="text-muted-foreground">
            Loading your home…
          </p>
        )}
        {home && <p className="text-muted-foreground">Time zone: {home.timeZone}</p>}
      </div>
      {home && <TrackerList zone={home.timeZone} />}
      <CategoryList />
    </div>
  );
}
