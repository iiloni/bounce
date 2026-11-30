import { Button } from '@/components/ui/button';
import { endExpiredSession } from '@/lib/auth';
import { reloadPage } from '@/lib/pageLoad';
import { useSyncStatus } from '@/lib/syncStatus';

/** Says why the server turns this page's requests down, with what to do about it. */
export function SessionNotice() {
  const { signedOut, incompatibility } = useSyncStatus();
  if (incompatibility) {
    const outdated = incompatibility === 'client-too-old';
    return (
      <Notice
        text={
          outdated
            ? 'This page is older than the Bounce server. Reload to update it.'
            : 'This page is newer than the Bounce server. Update the server, then reload.'
        }
        action="Reload"
        onAction={reloadPage}
      />
    );
  }
  if (signedOut) {
    return (
      <Notice text="Your session has ended." action="Sign in again" onAction={endExpiredSession} />
    );
  }
  return null;
}

function Notice({
  text,
  action,
  onAction,
}: {
  text: string;
  action: string;
  onAction: () => void;
}) {
  return (
    <div
      role="alert"
      className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-2xl bg-foreground/[0.05] p-4"
    >
      <p className="text-sm">{text}</p>
      <Button variant="outline" onClick={onAction}>
        {action}
      </Button>
    </div>
  );
}
