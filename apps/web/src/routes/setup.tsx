import { createFileRoute, redirect } from '@tanstack/react-router';
import { ServerSetup } from '@/components/ServerSetup/ServerSetup';
import { getAccounts } from '@/lib/auth';
import { authRedirectSearchSchema } from '@/lib/authRedirect';
import { choosesServer } from '@/lib/serverUrl';

/** The Android app's first screen: which Bounce server to connect to. */
export const Route = createFileRoute('/setup')({
  validateSearch: authRedirectSearchSchema,
  beforeLoad: () => {
    // Accounts are kept without their server's address: they must not be sent to another.
    if (!choosesServer() || getAccounts().length > 0) throw redirect({ to: '/' });
  },
  component: SetupPage,
});

function SetupPage() {
  const { redirect: returnTo } = Route.useSearch();
  return <ServerSetup returnTo={returnTo} />;
}
