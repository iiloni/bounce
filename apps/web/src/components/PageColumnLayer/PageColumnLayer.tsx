import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

/**
 * A layer over the page column, beside a desktop's dock and clear of a tracker's pane, for fixed
 * UI that slides with its page as the pager turns: what slides out of the column is cut off at
 * its edges rather than passing beside the dock or under the pane. Its children place themselves
 * in it as they would on the screen, with `absolute` for `fixed`. The layer stays put and clips
 * by overflow, not `clip-path`, which would cut the glass inside off from the page it blurs.
 */
export function PageColumnLayer({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      data-page-column-layer=""
      className={cn(
        'pointer-events-none fixed inset-y-0 right-[var(--detail-pane,0px)] left-[var(--dock-inline-space)] z-30 overflow-clip',
        className,
      )}
    >
      {children}
    </div>
  );
}
