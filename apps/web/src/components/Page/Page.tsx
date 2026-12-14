import { motion } from 'motion/react';
import { type ReactNode, type RefObject, useCallback, useLayoutEffect, useRef } from 'react';
import { type HeaderSelection, PageHeader } from '@/components/PageHeader/PageHeader';
import { SessionNotice } from '@/components/SessionNotice/SessionNotice';
import { settingsDragY, useSettingsSwipeY } from '@/lib/settingsSwipe';
import {
  centeredBox,
  type PageBox,
  pageGlideAt,
  paneReveal,
  usePaneGeometry,
} from '@/lib/splitView';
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
  box,
  children,
}: {
  title: string;
  /** What is selected on the page, which its header's corners turn into (`HeaderSelection`). */
  selection?: HeaderSelection | null;
  wide?: boolean;
  gallery?: boolean;
  /** Leaves the page when it is pulled away; without it the page does not pull. */
  onPull?: () => void;
  /**
   * Where the page sits in its column, for a page that moves aside for more than a tracker's
   * pane (`lib/filterPanel.ts`); centred by default.
   */
  box?: PageBox;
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

  const page = useRef<HTMLDivElement | null>(null);
  const content = useRef<HTMLDivElement>(null);
  usePaneGlide(page, content, box, gallery);
  const ref = useCallback(
    (element: HTMLDivElement | null) => {
      page.current = element;
      swipeRef(element);
    },
    [swipeRef],
  );

  return (
    <div
      ref={ref}
      data-page-pull={pulls ? '' : undefined}
      className={cn(
        'mx-auto flex w-full max-w-2xl flex-col',
        gallery ? 'md:max-w-7xl' : wide ? 'md:max-w-5xl' : 'md:max-w-3xl',
        // The whole screen above the dock takes the pull, however short the page.
        pulls && 'min-h-[calc(100dvh-var(--dock-space))]',
      )}
    >
      <PageHeader
        title={title}
        selection={selection}
        offsetY={pulls ? swipeY : undefined}
        box={gallery ? box : undefined}
      />
      {/* The content moves rather than the page, so its fixed header and the dock stay
          untransformed and move by the same offset themselves. */}
      <motion.div
        ref={content}
        data-page-body=""
        className="flex flex-col gap-6 pt-4 pr-[max(1rem,var(--safe-right))] pl-[max(1rem,var(--safe-left))] md:px-8"
        style={pulls ? { y: swipeY } : undefined}
      >
        <SessionNotice />
        {children}
      </motion.div>
    </div>
  );
}

/**
 * Brings the page's content to its place beside a tracker's pane with the pane, rather than in
 * the one step its column takes (`pageGlideAt`). A page with room for a gallery takes its new
 * width at once and lets its gallery spring its cards there (`CatalogMasonry`), so the gallery
 * lays out once; what spans the page there, as Deleted does, follows the width through
 * `.pane-glide-width`. Any other page is little more than a column of rows and narrows or widens
 * with the pane, so its rows reflow as it goes rather than all at once.
 *
 * Written to the element directly, in the same commit as the column's new width, so nothing is
 * ever drawn where the page has not been: Pulse's cards, which spring to a new place, would see a
 * move to spring. `translate` composes with the pull's transform, and is gone at rest.
 */
function usePaneGlide(
  page: RefObject<HTMLDivElement | null>,
  content: RefObject<HTMLDivElement | null>,
  box: PageBox | undefined,
  gallery: boolean,
) {
  const geometry = usePaneGeometry();
  useLayoutEffect(() => {
    const outer = page.current;
    const element = content.current;
    if (!geometry || !outer || !element) return;
    const maxWidth = Number.parseFloat(getComputedStyle(outer).maxWidth);
    const pageBox = box ?? centeredBox(Number.isFinite(maxWidth) ? maxWidth : Infinity);
    const update = () => {
      const glide = pageGlideAt(geometry, pageBox, paneReveal.get());
      element.style.translate = glide ? `${glide.x}px 0` : '';
      element.style.width = glide && !gallery ? `${glide.width}px` : '';
      if (glide && gallery) element.style.setProperty('--pane-glide-extra', `${glide.extra}px`);
      else element.style.removeProperty('--pane-glide-extra');
    };
    update();
    const stop = paneReveal.on('change', update);
    const stopFollowing = pageBox.follows?.on('change', update);
    return () => {
      stop();
      stopFollowing?.();
      element.style.translate = '';
      element.style.width = '';
      element.style.removeProperty('--pane-glide-extra');
    };
  }, [geometry, box, gallery, page, content]);
}
