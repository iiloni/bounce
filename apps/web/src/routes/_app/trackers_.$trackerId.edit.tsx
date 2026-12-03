import { createFileRoute } from '@tanstack/react-router';
import { EditTrackerPage } from '@/components/TrackerFormPage/TrackerFormPage';

export const Route = createFileRoute('/_app/trackers_/$trackerId/edit')({
  component: EditPage,
  staticData: { holdsLaunchScreen: true },
});

function EditPage() {
  const { trackerId } = Route.useParams();
  return <EditTrackerPage key={trackerId} trackerId={trackerId} />;
}
