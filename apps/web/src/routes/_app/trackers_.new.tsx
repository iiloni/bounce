import { createFileRoute } from '@tanstack/react-router';
import { NewTrackerPage } from '@/components/TrackerFormPage/TrackerFormPage';

export const Route = createFileRoute('/_app/trackers_/new')({
  component: NewTrackerPage,
  staticData: { holdsLaunchScreen: true },
});
