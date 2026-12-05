import { Page } from '@/components/Page/Page';
import { TrackerCatalog } from '@/components/TrackerCatalog/TrackerCatalog';
import { openTrackerDetail } from '@/components/TrackerDetail/TrackerDetail';

/** The catalog of every tracker, for management: grouped, filtered and searched. */
export default function TrackersPage() {
  return (
    <Page title="Trackers" gallery>
      <TrackerCatalog onSelectTracker={openTrackerDetail} />
    </Page>
  );
}
