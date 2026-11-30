import { createFileRoute, Link, Outlet } from '@tanstack/react-router';
import { useAdminAccess } from '@/lib/settings';

export const Route = createFileRoute('/_app/settings')({ component: SettingsPage });

const tab =
  'flex min-h-11 items-center rounded-full px-4 font-medium text-muted-foreground text-sm outline-none transition-colors hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-[current=page]:bg-foreground/[0.07] aria-[current=page]:text-foreground';

function SettingsPage() {
  const admin = useAdminAccess();
  return (
    <div className="flex flex-col gap-6">
      <h1 className="px-1 font-bold font-display text-3xl tracking-tight">Settings</h1>
      {/* One page is not a choice: the tabs are for the account that has another. */}
      {admin && (
        <nav aria-label="Settings" className="flex gap-1">
          <Link to="/settings/account" className={tab}>
            Account
          </Link>
          <Link to="/settings/admin/users" className={tab}>
            Users
          </Link>
        </nav>
      )}
      <Outlet />
    </div>
  );
}
