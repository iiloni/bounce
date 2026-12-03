import { createFileRoute } from '@tanstack/react-router';

// MainPagePager draws the page, and keeps the incoming one mounted when a swipe commits the route.
export const Route = createFileRoute('/_app/insights')({
  component: () => null,
  staticData: { holdsLaunchScreen: true },
});
