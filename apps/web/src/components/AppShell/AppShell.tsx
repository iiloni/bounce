import { Link, Outlet } from '@tanstack/react-router';
import { Settings } from 'lucide-react';
import { AccountSwitcher } from '@/components/AccountSwitcher/AccountSwitcher';
import { SignOutAccountHost } from '@/components/AccountSwitcher/SignOutAccountHost';
import { BrandLockup } from '@/components/BrandLockup/BrandLockup';
import { Hint } from '@/components/Hint/Hint';
import { SessionNotice } from '@/components/SessionNotice/SessionNotice';
import { SyncIndicator } from '@/components/SyncIndicator/SyncIndicator';
import { Button } from '@/components/ui/button';
import { WebUpdatePrompt } from '@/components/WebUpdatePrompt/WebUpdatePrompt';
// Every signed-in page syncs and sends, whatever it shows. Not from the route's own file, which
// the sign-in page loads too: this opens the account's data.
import '@/lib/collections';

/** What every signed-in page shows around its own content. */
export function AppShell() {
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col pt-[var(--safe-top)] pr-[max(1rem,var(--safe-right))] pb-[calc(max(var(--safe-bottom),var(--keyboard))+1.5rem)] pl-[max(1rem,var(--safe-left))]">
      <header className="flex items-center gap-1 py-2">
        <Link
          to="/"
          className="mr-auto flex min-h-11 items-center rounded-md outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <BrandLockup size="small" />
        </Link>
        <SyncIndicator />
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
      <WebUpdatePrompt />
    </div>
  );
}
