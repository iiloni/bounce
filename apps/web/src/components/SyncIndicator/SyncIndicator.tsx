import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { endExpiredSession } from '@/lib/auth';
import { useBackHandler } from '@/lib/backButton';
import { prepareToLeavePage, StayError } from '@/lib/leavePage';
import { type BlockedChange, type Needing, useSyncStatus } from '@/lib/syncStatus';

const PILL = 'flex items-center gap-1 rounded-full bg-secondary py-0.5 pr-0.5 pl-2.5';
const PILL_BUTTON =
  'min-h-11 rounded-full px-2 font-medium text-brand underline-offset-2 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/60 disabled:opacity-60';

/** Says why changes are not reaching the server, and nothing when they are. */
export function SyncIndicator() {
  const { pending, offline, signedOut, incompatibility, sharedTab, blocked } = useSyncStatus();
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A notice belongs to the expiry it was about, not to a later one.
  // biome-ignore lint/correctness/useExhaustiveDependencies: resets whenever signedOut changes.
  useEffect(() => setError(null), [signedOut]);
  // A page restored from the back/forward cache comes back with the button still disabled.
  useEffect(() => {
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) setLeaving(false);
    };
    window.addEventListener('pageshow', restored);
    return () => window.removeEventListener('pageshow', restored);
  }, []);
  async function signInAgain() {
    setLeaving(true);
    setError(null);
    try {
      await prepareToLeavePage();
      await endExpiredSession();
    } catch (reason) {
      setLeaving(false);
      setError(
        reason instanceof StayError
          ? reason.message
          : 'Changes are still being saved on this device. Try again in a moment.',
      );
    }
  }
  const label = signedOut
    ? 'Signed out'
    : incompatibility === 'client-too-old'
      ? 'Update the app to sync'
      : incompatibility === 'server-too-old'
        ? 'Update the server to sync'
        : offline
          ? sharedTab
            ? 'Offline · use the other tab'
            : 'Offline'
          : blocked
            ? 'Blocked'
            : pending > 0
              ? 'Saving…'
              : null;
  if (!label) return null;
  const status = (
    <span role="status">
      {label}
      {pending > 0 && (signedOut || offline || incompatibility || blocked)
        ? ` · ${pending} unsaved`
        : ''}
    </span>
  );
  if (blocked && !signedOut && !incompatibility && !offline)
    return (
      <span data-sync-indicator="" className={`${PILL} text-xs`}>
        {status}
        <BlockedDetails key={blocked.id} change={blocked} />
      </span>
    );
  if (!signedOut)
    return (
      <span data-sync-indicator="" className="rounded-full bg-secondary px-2.5 py-0.5 text-xs">
        {status}
      </span>
    );
  return (
    <span data-sync-indicator="" className="relative text-xs">
      <span className={PILL}>
        {status}
        <button
          type="button"
          className={PILL_BUTTON}
          disabled={leaving}
          onClick={() => void signInAgain()}
        >
          Sign in again
        </button>
      </span>
      {/* Beside the header's other controls, the reason hangs below rather than pushing them. */}
      {error && (
        <p
          role="alert"
          className="glass-thick absolute top-full right-0 z-10 mt-1 w-64 rounded-2xl p-3 text-sm"
        >
          {error}
        </p>
      )}
    </span>
  );
}

const NOT_DISCARDED = 'It could not be discarded. Try again in a moment.';
/** For a toast, once the question is gone. */
const UNSEEN = 'A change was not discarded';

/**
 * Says what holds the queue up, and is the way out when it will not end by itself: the change stays
 * first in line, so nothing after it is sent until it gets through or is discarded.
 */
function BlockedDetails({ change }: { change: BlockedChange }) {
  const [open, setOpen] = useState(false);
  /** What the user was told goes with it, once they are asked. */
  const [needing, setNeeding] = useState<Needing | null>(null);
  const [discarding, setDiscarding] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const actions = useRef<HTMLDivElement>(null);
  function toggle(next: boolean) {
    setOpen(next);
    setNeeding(null);
    setNotice(null);
  }
  /** Swaps the buttons, and keeps the focus on them: the one that had it goes away. */
  function ask(next: Needing | null) {
    flushSync(() => {
      setNeeding(next);
      setNotice(null);
    });
    actions.current?.querySelector('button')?.focus();
  }
  useBackHandler(open, () => toggle(false));
  async function confirm() {
    try {
      const { whatNeeds } = await import('@/lib/collections');
      ask(whatNeeds(change.id));
    } catch (reason) {
      fail(reason);
    }
  }
  function fail(reason: unknown) {
    console.warn('A blocked change could not be discarded', reason);
    // The question goes away with "Blocked", also while the device is still at it.
    if (actions.current) setNotice(NOT_DISCARDED);
    else toast.error(UNSEEN, { description: 'Try again in a moment.' });
  }
  async function discard() {
    setDiscarding(true);
    setNotice(null);
    try {
      const { discardBlockedWrite } = await import('@/lib/collections');
      const more = await discardBlockedWrite(change.id, needing?.ids);
      if (!more) return;
      if (!actions.current) {
        toast.error(UNSEEN, { description: 'More changes need it now.' });
        return;
      }
      setNeeding(more);
      setNotice('More changes need it now. Nothing is discarded yet.');
    } catch (reason) {
      fail(reason);
    } finally {
      setDiscarding(false);
    }
  }
  return (
    <Popover open={open} onOpenChange={toggle}>
      <PopoverTrigger className={PILL_BUTTON}>Details</PopoverTrigger>
      <PopoverContent
        align="end"
        collisionPadding={12}
        aria-label="Blocked change"
        className="flex w-[min(20rem,calc(100vw-1.5rem))] flex-col gap-2 p-4 text-sm"
      >
        <p className="font-semibold">Something is blocking a change</p>
        <p className="break-words">{change.label}</p>
        <p className="text-muted-foreground">
          {needing
            ? `Discard this change? It is undone here and cannot be brought back. The ${needing.text ? 'other ' : ''}changes after it are then sent.`
            : 'A proxy or firewall between this device and your server refuses it. It is kept on this device and tried again, and the changes after it wait.'}
        </p>
        {needing?.text && <p className="break-words">What needs it goes too: {needing.text}.</p>}
        {notice && (
          <p role="alert" className="text-destructive">
            {notice}
          </p>
        )}
        <div ref={actions} className="mt-1 flex justify-end gap-2">
          {needing ? (
            <>
              <Button variant="ghost" disabled={discarding} onClick={() => ask(null)}>
                Keep it
              </Button>
              <Button variant="destructive" disabled={discarding} onClick={() => void discard()}>
                Discard
              </Button>
            </>
          ) : (
            <Button variant="outline" onClick={() => void confirm()}>
              Discard change…
            </Button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
