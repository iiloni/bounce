import { Page } from '@/components/Page/Page';
import { Pulse } from '@/components/Pulse/Pulse';
import { openTrackerDetail } from '@/components/TrackerDetail/TrackerDetail';
import { useShowHomeFreshness } from '@/lib/userSettings';

/** Pulse, the default page: the radar of what needs attention. */
export default function PulsePage() {
  const showHomeFreshness = useShowHomeFreshness();
  return (
    <Page title="Pulse" gallery>
      <Pulse showHomeFreshness={showHomeFreshness} onSelectTracker={openTrackerDetail} />
    </Page>
  );
}
