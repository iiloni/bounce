import { createFileRoute, Outlet, useChildMatches } from '@tanstack/react-router';
import { Page } from '@/components/Page/Page';
import { SettingsLayout } from '@/components/SettingsLayout/SettingsLayout';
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
  // An admin page opened before the server confirms the role is not listed, so it is not shown
  // as the open one either.
  const current = page?.section === 'Admin' && !admin ? null : page;
  return (
    <Page title={wide ? 'Settings' : (current?.label ?? 'Settings')} wide={wide}>
      <SettingsLayout current={current} wide={wide} admin={admin}>
        <Outlet />
      </SettingsLayout>
    </Page>
  );
}
