import { ListChecks } from 'lucide-react';
import { EmptyState } from '@/components/EmptyState/EmptyState';
import { Page } from '@/components/Page/Page';
import { useLaunchScreenReady } from '@/lib/launchScreen';

/** The catalog of every tracker, for management. A calm placeholder until it is built. */
export default function TrackersPage() {
  // Nothing here waits for rows.
  useLaunchScreenReady(true);
  return (
    <Page title="Trackers">
      <EmptyState icon={ListChecks} title="The catalog is on its way">
        Every tracker, grouped and filtered, will be listed here. Pulse shows them for now.
      </EmptyState>
    </Page>
  );
}
