import { createFileRoute } from '@tanstack/react-router';
import { HomeSummary } from '@/components/HomeSummary/HomeSummary';

export const Route = createFileRoute('/_app/')({
  staticData: { holdsLaunchScreen: true },
  component: HomeSummary,
});
