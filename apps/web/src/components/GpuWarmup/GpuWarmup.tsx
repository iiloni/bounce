import { Check, GripVertical, LogOut, type LucideIcon, UserPlus, X } from 'lucide-react';
import { useEffect, useState } from 'react';

/** After the page is up and its entry animations are over. */
const START_MS = 1200;
/** How long each sample stays: several frames, so it is certain to be drawn. */
const STAGE_MS = 250;

type Stage = 'waiting' | 'sheet' | 'floating' | 'done';

/**
 * Draws a sample of what opens over a page, all but invisibly, a moment after the app starts.
 * Throw's `GpuWarmup`, with Bounce's surfaces.
 *
 * Why: a phone's GPU builds a pipeline the first time each kind of thing is drawn (text,
 * glass, icons, tinted rounded boxes, ...). The first sheet opened after a launch draws many
 * kinds for the first time, partly while it slides in, which drops frames in that one
 * transition. Drawn here first, they are built while nothing moves.
 *
 * How: the samples sit in a full-screen box at 1% opacity. The browser skips what cannot be
 * seen (no opacity, hidden, off screen or clipped away), so they have to be faintly there;
 * at 1% they change no pixel by more than a few levels in 255. The two samples go in turns,
 * which spreads the one slow frame this costs over two.
 *
 * Keeping it useful: a pipeline goes with a kind of drawing, not with its content, so one of
 * each is enough and the text is filler. When a surface that opens over a page gains something
 * that looks new, add one here. Nothing breaks if it is left out or if a browser stops needing
 * this: the first open only goes back to building pipelines as it draws. To check, trace the
 * Android WebView during a first open and count `VulkanCreateGraphicsPipelines`.
 *
 * It names nothing a person or a test could find: no roles, labels or `data-` hooks.
 */
export function GpuWarmup() {
  const [stage, setStage] = useState<Stage>('waiting');

  useEffect(() => {
    if (stage === 'done') return;
    const timer = setTimeout(
      () => setStage(stage === 'waiting' ? 'sheet' : stage === 'sheet' ? 'floating' : 'done'),
      stage === 'waiting' ? START_MS : STAGE_MS,
    );
    return () => clearTimeout(timer);
  }, [stage]);

  if (stage === 'waiting' || stage === 'done') return null;
  return (
    <div aria-hidden inert className="pointer-events-none fixed inset-0 z-[1] opacity-[0.01]">
      {stage === 'sheet' ? <SheetSample /> : <FloatingSample />}
    </div>
  );
}

const icon = (Icon: LucideIcon) => (
  <span className="flex size-11 items-center justify-center">
    <Icon className="size-5" />
  </span>
);

const button = 'flex h-11 items-center rounded-md px-4 font-medium text-sm shadow-xs';

/** A form on the bottom sheet: the dimmed page, the thick glass, its grip, fields and buttons. */
function SheetSample() {
  return (
    <div className="absolute inset-0 bg-black/30">
      <div className="glass-thick absolute inset-x-3 bottom-[max(var(--safe-bottom),0.75rem)] mx-auto flex max-w-md flex-col gap-4 rounded-[28px] px-5 pb-4">
        <span className="mx-auto mt-2.5 h-1 w-9 rounded-full bg-foreground/20" />
        <div className="flex items-center justify-between">
          <span className="font-display font-semibold text-xl tracking-[-0.01em]">Aa Bb</span>
          {icon(X)}
        </div>
        <p className="text-muted-foreground text-sm">Aa Bb Cc 123</p>
        <span className="flex h-11 items-center rounded-md border border-input px-3 text-base shadow-xs">
          Aa Bb
        </span>
        <span className="flex h-11 items-center rounded-md border border-ring px-3 text-base ring-[3px] ring-ring/50">
          Aa Bb
        </span>
        <p className="text-destructive text-sm">Aa Bb</p>
        <div className="flex justify-end gap-2">
          <span className={`${button} border bg-background`}>Aa</span>
          <span className={`${button} bg-destructive text-background`}>Aa</span>
          <span className={`${button} bg-primary text-primary-foreground`}>Aa</span>
        </div>
      </div>
    </div>
  );
}

/** What floats over a page without dimming it: the list of accounts, a menu and a toast. */
function FloatingSample() {
  return (
    <div className="absolute inset-0 flex flex-col items-end gap-3 px-3 pt-[calc(var(--safe-top)+0.5rem)]">
      <div className="glass flex min-h-11 items-center gap-1 self-center rounded-[1.5rem] pl-4 text-sm">
        <span className="font-medium">Aa Bb Cc</span>
        {icon(X)}
      </div>
      <div className="glass-thick w-80 max-w-full rounded-2xl p-2">
        <div className="flex min-h-14 items-center gap-3 rounded-xl bg-foreground/[0.05] px-2">
          {icon(GripVertical)}
          <span className="flex size-9 items-center justify-center rounded-full bg-secondary font-semibold text-sm">
            Aa
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium">Aa Bb</span>
            <span className="block truncate text-muted-foreground text-xs">Aa Bb Cc</span>
          </span>
          {icon(Check)}
        </div>
        <div className="flex min-h-11 items-center text-sm">{icon(UserPlus)} Aa Bb</div>
      </div>
      <div className="rounded-md border bg-popover p-1 text-destructive text-sm shadow-md">
        <div className="flex min-h-11 items-center rounded-sm bg-accent pr-3">
          {icon(LogOut)} Aa Bb
        </div>
      </div>
    </div>
  );
}
