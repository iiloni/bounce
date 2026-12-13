import { createFileRoute, redirect } from '@tanstack/react-router';

/**
 * A tracker is changed in its view now (ADR 0008). An old link to its edit form opens the view
 * on the catalog instead.
 */
export const Route = createFileRoute('/_app/trackers_/$trackerId/edit')({
  beforeLoad: ({ params }) => {
    throw redirect({ to: '/trackers', search: { tracker: params.trackerId }, replace: true });
  },
});
