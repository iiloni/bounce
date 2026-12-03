import { createFileRoute, redirect } from '@tanstack/react-router';
import { DEFAULT_SETTINGS_PATH } from '@/lib/settings';

export const Route = createFileRoute('/_app/settings/')({
  beforeLoad: () => {
    throw redirect({ to: DEFAULT_SETTINGS_PATH, replace: true });
  },
});
