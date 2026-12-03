import { Page } from '@/components/Page/Page';
import { Pulse } from '@/components/Pulse/Pulse';

/** Pulse, the default page: the radar of what needs attention. */
export default function PulsePage() {
  // Shows Home Freshness % until the per-user setting that can hide it is read here.
  return (
    <Page title="Pulse">
      <Pulse />
    </Page>
  );
}
