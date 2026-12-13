import { Insights } from '@/components/Insights/Insights';
import { Page } from '@/components/Page/Page';
import { openTrackerDetail } from '@/components/TrackerDetail/TrackerDetail';

/** Insights: how trackers drift from due and when they get done, described and never scored. */
export default function InsightsPage() {
  return (
    <Page title="Insights">
      <Insights onSelectTracker={openTrackerDetail} />
    </Page>
  );
}
