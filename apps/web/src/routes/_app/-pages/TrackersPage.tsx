import { HomeSummary } from '@/components/HomeSummary/HomeSummary';
import { Page } from '@/components/Page/Page';

/**
 * The catalog of every tracker, for management. Until it is built, a stand-in lists them with
 * their history, deleted ones to restore, and the categories.
 */
export default function TrackersPage() {
  return (
    <Page title="Trackers">
      <HomeSummary />
    </Page>
  );
}
