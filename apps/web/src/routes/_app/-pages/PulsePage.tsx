import { HomeSummary } from '@/components/HomeSummary/HomeSummary';
import { Page } from '@/components/Page/Page';

/** Pulse, the default page. Until it is built, the placeholder lists trackers and categories. */
export default function PulsePage() {
  return (
    <Page title="Pulse">
      <HomeSummary />
    </Page>
  );
}
