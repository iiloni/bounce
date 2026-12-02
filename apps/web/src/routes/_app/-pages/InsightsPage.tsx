import { ChartColumn } from 'lucide-react';
import { EmptyState } from '@/components/EmptyState/EmptyState';
import { Page } from '@/components/Page/Page';
import { useLaunchScreenReady } from '@/lib/launchScreen';

/** Drift, completion rhythm and history. A calm placeholder until it is built. */
export default function InsightsPage() {
  // Nothing here waits for rows.
  useLaunchScreenReady(true);
  return (
    <Page title="Insights">
      <EmptyState icon={ChartColumn} title="Insights are on their way">
        How trackers drift and when they get done will be described here.
      </EmptyState>
    </Page>
  );
}
