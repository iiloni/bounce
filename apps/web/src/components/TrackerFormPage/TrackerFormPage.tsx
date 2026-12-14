import { useRouter } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Page } from '@/components/Page/Page';
import { type FormSnapshot, TrackerForm } from '@/components/TrackerForm/TrackerForm';
import { lastMainPage } from '@/lib/dockState';
import { useLaunchScreenReady } from '@/lib/launchScreen';
import { useLocalRowsReady } from '@/lib/localRows';
import { useDesktop } from '@/lib/media';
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

/**
 * A form left unsaved, which its toast's Undo opens again. Only in memory: a page belongs to one
 * account, and a reload is held while the form has anything in it.
 */
let restoring: FormSnapshot | null = null;

/**
 * Leaving a form with something in it, by Cancel, Back, Escape, the dock or a pull, does not ask: it
 * says so, with Undo to carry on where it was. An empty one just leaves.
 */
function useDiscardWithUndo() {
  const router = useRouter();
  const latest = useRef<FormSnapshot | null>(null);
  const [initial] = useState(() => restoring ?? undefined);
  useEffect(() => {
    restoring = null;
  }, []);
  // A page that mounts again at once, as React's development checks do, was not left.
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const left = latest.current;
      if (!left) return;
      queueMicrotask(() => {
        if (mounted.current) return;
        const name = left.draft.name.trim();
        toast(name ? `Discarded “${name}”.` : 'Discarded the new tracker.', {
          action: {
            label: 'Undo',
            onClick: () => {
              restoring = left;
              void router.navigate({ to: '/trackers/new' });
            },
          },
        });
      });
    };
  }, [router]);
  return { initial, latest };
}

/** The new tracker form, a page of its own: the dock's create button opens it. */
export function NewTrackerPage() {
  // Today, and so the form's defaults, come from the home's time zone.
  const ready = useLocalRowsReady('homes');
  useLaunchScreenReady(useLocalRowsReady('homes', 'tags'));
  const today = useToday();
  const leave = useLeave();
  const name = useNameFocus(ready);
  const desktop = useDesktop();
  const { initial, latest } = useDiscardWithUndo();
  return (
    // On a phone a pull leaves it as Cancel does, with Undo for anything in it.
    <Page title="New tracker" wide onPull={desktop ? undefined : leave}>
      {ready && (
        <TrackerForm
          today={today}
          nameRef={name}
          initial={initial}
          latest={latest}
          actions={desktop ? 'inline' : 'dock'}
          onDone={leave}
          onCancel={leave}
        />
      )}
    </Page>
  );
}
