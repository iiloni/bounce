import { useRouter } from '@tanstack/react-router';
import { useEffect, useRef } from 'react';
import { Page } from '@/components/Page/Page';
import { TrackerForm } from '@/components/TrackerForm/TrackerForm';
import { lastMainPage } from '@/lib/dockState';
import { useLaunchScreenReady } from '@/lib/launchScreen';
import { useLocalRowsReady } from '@/lib/localRows';
import { useToday } from '@/lib/useToday';

/**
 * Leaves the form's page for the one it was opened from, as Back would, so Back does not return
 * to the form; opened by its address, for the main page last open.
 */
function useLeave() {
  const router = useRouter();
  return () => {
    if (router.history.canGoBack()) router.history.back();
    else void router.navigate({ to: lastMainPage.get(), replace: true });
  };
}

/** Puts focus in the form's first field once it is drawn. */
function useNameFocus(shown: boolean) {
  const name = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (shown) name.current?.focus({ preventScroll: true });
  }, [shown]);
  return name;
}

/** The new tracker form, a page of its own: the dock's create button opens it. */
export function NewTrackerPage() {
  // Today, and so the form's defaults, come from the home's time zone.
  const ready = useLocalRowsReady('homes');
  useLaunchScreenReady(useLocalRowsReady('homes', 'tags'));
  const today = useToday();
  const leave = useLeave();
  const name = useNameFocus(ready);
  return (
    <Page title="New tracker">
      {ready && <TrackerForm today={today} nameRef={name} onDone={leave} onCancel={leave} />}
    </Page>
  );
}
