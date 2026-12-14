import { motion } from 'motion/react';
import { type ReactNode, useLayoutEffect } from 'react';
import { type HeaderSelection, PageHeader } from '@/components/PageHeader/PageHeader';
import { SessionNotice } from '@/components/SessionNotice/SessionNotice';
import { settingsDragY, useSettingsSwipeY } from '@/lib/settingsSwipe';
import { touchOwnedElsewhere, useSwipeToDismiss } from '@/lib/useSwipeToDismiss';
import { cn } from '@/lib/utils';

/**
 * A page of the app: its header, why the server turns it down if it does, and its content.
 * A `wide` page has room on a desktop for a column beside its content, as Settings lists its
 * pages; a `gallery` page has room for a gallery of cards and a column beside it, as the
 * Trackers catalog has. A page that `onPull` closes, as Settings and the new tracker page do on a
 * phone, leaves by a pull down at its top or up at its bottom, Catch's and Throw's: its title,
 * content and the dock move with the finger (`lib/settingsSwipe.ts`).
 */
export function Page({
  title,
  wide = false,
  gallery = false,
  selection = null,
  onPull,
  children,
}: {
  title: string;
  /** What is selected on the page, which its header's corners turn into (`HeaderSelection`). */
  selection?: HeaderSelection | null;
  wide?: boolean;
  gallery?: boolean;
  /** Leaves the page when it is pulled away; without it the page does not pull. */
  onPull?: () => void;
  children: ReactNode;
}) {
  const pulls = onPull !== undefined;
  const swipeY = useSettingsSwipeY();
  const swipeRef = useSwipeToDismiss({
    dragY: settingsDragY,
    onDismiss: () => onPull?.(),
    enabled: pulls,
    scrollElement: document.scrollingElement ?? document.documentElement,
    canStart: (event) => !touchOwnedElsewhere(event),
  });

  // biome-ignore lint/correctness/useExhaustiveDependencies: Switching pages or layout cancels the shared pull as well as leaving.
  useLayoutEffect(() => {
    if (!pulls) return;
    const reset = () => {
      settingsDragY.stop();
      settingsDragY.set(0);
    };
    reset();
    return reset;
  }, [pulls, title]);

  return (
    <div
      ref={swipeRef}
      data-page-pull={pulls ? '' : undefined}
      className={cn(
        'mx-auto flex w-full max-w-2xl flex-col',
        gallery ? 'md:max-w-7xl' : wide ? 'md:max-w-5xl' : 'md:max-w-3xl',
        // The whole screen above the dock takes the pull, however short the page.
        pulls && 'min-h-[calc(100dvh-var(--dock-space))]',
      )}
    >
      <PageHeader title={title} selection={selection} offsetY={pulls ? swipeY : undefined} />
      {/* The content moves rather than the page, so its fixed header and the dock stay
          untransformed and move by the same offset themselves. */}
      <motion.div
        className="flex flex-col gap-6 pt-4 pr-[max(1rem,var(--safe-right))] pl-[max(1rem,var(--safe-left))] md:px-8"
        style={pulls ? { y: swipeY } : undefined}
      >
        <SessionNotice />
        {children}
      </motion.div>
    </div>
  );
}
