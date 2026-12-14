import { createFileRoute, Outlet, useChildMatches, useNavigate } from '@tanstack/react-router';
import { Page } from '@/components/Page/Page';
import { SettingsLayout } from '@/components/SettingsLayout/SettingsLayout';
import { lastMainPage } from '@/lib/dockState';
import { useDesktop } from '@/lib/media';
import { settingsPageFor, useAdminAccess } from '@/lib/settings';

export const Route = createFileRoute('/_app/settings')({ component: SettingsPage });

function SettingsPage() {
  // The destination's, before the outgoing page's snapshot is taken.
  const page = useChildMatches({
    select: (matches) => settingsPageFor(matches.at(-1)?.pathname ?? ''),
  });
  const admin = useAdminAccess();
  const wide = useDesktop();
  const navigate = useNavigate();
  // An admin page opened before the server confirms the role is not listed, so it is not shown
  // as the open one either.
  const current = page?.section === 'Admin' && !admin ? null : page;
  return (
    <Page
      title={wide ? 'Settings' : (current?.label ?? 'Settings')}
      wide={wide}
      // On a phone a pull leaves Settings as the dock's Back does.
      onPull={wide ? undefined : () => void navigate({ to: lastMainPage.get() })}
    >
      <SettingsLayout current={current} wide={wide} admin={admin}>
        <Outlet />
      </SettingsLayout>
    </Page>
  );
}
