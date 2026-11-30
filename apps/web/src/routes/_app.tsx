import { createFileRoute, Link, Outlet, redirect } from '@tanstack/react-router';
import { Settings } from 'lucide-react';
import { useEffect } from 'react';
import { toast } from 'sonner';
import { AccountSwitcher } from '@/components/AccountSwitcher/AccountSwitcher';
import { SignOutAccountHost } from '@/components/AccountSwitcher/SignOutAccountHost';
import { BrandLockup } from '@/components/BrandLockup/BrandLockup';
import { Hint } from '@/components/Hint/Hint';
import { SessionNotice } from '@/components/SessionNotice/SessionNotice';
import { Button } from '@/components/ui/button';
import { arrivedBySwitching, followAccountChanges } from '@/lib/accounts';
import { getAuthToken, getSignedInUser } from '@/lib/auth';

export const Route = createFileRoute('/_app')({
  beforeLoad: ({ location }) => {
    if (!getAuthToken()) throw redirect({ to: '/login', search: { redirect: location.href } });
  },
  component: App,
});

function App() {
  // A tab whose account signs out elsewhere moves on to another (Throw's ADR 0016).
  useEffect(followAccountChanges, []);
  useEffect(() => {
    // The pages look much the same for every account, so a switch says whose they are now.
    const user = getSignedInUser();
    if (user && arrivedBySwitching()) toast(`Switched to ${user.name || user.email}`);
  }, []);
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col pt-[var(--safe-top)] pr-[max(1rem,var(--safe-right))] pb-[calc(var(--safe-bottom)+1.5rem)] pl-[max(1rem,var(--safe-left))]">
      <header className="flex items-center gap-1 py-2">
        <Link
          to="/"
          className="mr-auto flex min-h-11 items-center rounded-md outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <BrandLockup size="small" />
        </Link>
        <Hint label="Settings" side="bottom">
          <Button asChild variant="ghost" size="icon" className="rounded-full">
            <Link to="/settings/account" aria-label="Settings">
              <Settings className="size-5" aria-hidden />
            </Link>
          </Button>
        </Hint>
        <AccountSwitcher />
      </header>
      <SessionNotice />
      <main className="flex flex-1 flex-col pt-4">
        <Outlet />
      </main>
      <SignOutAccountHost />
    </div>
  );
}
