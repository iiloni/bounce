import { useRouter } from '@tanstack/react-router';
import { useEffect, useRef } from 'react';
import { Page } from '@/components/Page/Page';
import { openTrackerDetail } from '@/components/TrackerDetail/TrackerDetail';
import { TrackerForm } from '@/components/TrackerForm/TrackerForm';
import { useTrackers } from '@/lib/collections';
import { lastMainPage } from '@/lib/dockState';
import { useLaunchScreenReady } from '@/lib/launchScreen';
import { useLocalRowsReady } from '@/lib/localRows';
import { useTrackerTagIds } from '@/lib/tags';
import { useToday } from '@/lib/useToday';

/**
 * Leaves a form's page for the one it was opened from, as Back would, so Back does not return to
 * the form; opened by its address, for the main page last open. `then` runs once that page is
 * shown.
 */
function useLeave() {
  const router = useRouter();
  return (then?: () => void) => {
    if (then) {
      const stop = router.subscribe('onRendered', () => {
        stop();
        then();
      });
    }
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
  useLaunchScreenReady(useLocalRowsReady('homes', 'categories', 'tags'));
  const today = useToday();
  const leave = useLeave();
  const name = useNameFocus(ready);
  return (
    <Page title="New tracker">
      {ready && (
        <TrackerForm today={today} nameRef={name} onDone={() => leave()} onCancel={() => leave()} />
      )}
    </Page>
  );
}

/** A tracker's edit form, a page of its own that goes back to the tracker's detail. */
export function EditTrackerPage({ trackerId }: { trackerId: string }) {
  const ready = useLocalRowsReady('homes', 'categories', 'tags', 'trackers', 'trackerTags');
  const { trackers, isLoading } = useTrackers();
  const { tagIds, isLoading: tagsLoading } = useTrackerTagIds(trackerId);
  // The form starts from the tracker as it is, so it waits for all of it.
  const loaded = ready && !isLoading && !tagsLoading;
  useLaunchScreenReady(loaded);
  const tracker = trackers.find(({ id }) => id === trackerId);
  const today = useToday();
  const leave = useLeave();
  const name = useNameFocus(loaded && tracker !== undefined);
  const back = () => leave(() => openTrackerDetail(trackerId));
  return (
    <Page title="Edit tracker">
      {loaded &&
        (tracker ? (
          <TrackerForm
            tracker={tracker}
            tagIds={tagIds}
            today={today}
            nameRef={name}
            onDone={back}
            onCancel={back}
          />
        ) : (
          <p className="text-muted-foreground">
            This tracker is not here. It may have been removed on another device.
          </p>
        ))}
    </Page>
  );
}
