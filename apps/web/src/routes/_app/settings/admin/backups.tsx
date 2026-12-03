import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { useCallback } from 'react';
import { ServerBackups } from '@/components/ServerBackups/ServerBackups';
import { authClient } from '@/lib/auth';
import { DEFAULT_SETTINGS_PATH } from '@/lib/settings';

export const Route = createFileRoute('/_app/settings/admin/backups')({ component: Backups });

function Backups() {
  const navigate = useNavigate();
  const { refetch } = authClient.useSession();
  // The server has stopped treating this account as its admin: fetch the session again so the
  // admin pages stop being listed, and leave for one this account can open.
  const accessDenied = useCallback(() => {
    void refetch();
    void navigate({ to: DEFAULT_SETTINGS_PATH, replace: true });
  }, [navigate, refetch]);
  return <ServerBackups onAccessDenied={accessDenied} />;
}
