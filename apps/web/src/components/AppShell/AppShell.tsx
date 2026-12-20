import { Outlet } from '@tanstack/react-router';
import { type MotionStyle, motion, useTransform } from 'motion/react';
import { useEffect, useMemo } from 'react';
import { SignOutAccountHost } from '@/components/AccountSwitcher/SignOutAccountHost';
import { AppUpdatePrompt } from '@/components/AppUpdatePrompt/AppUpdatePrompt';
import { Dock, SideDock } from '@/components/Dock/Dock';
import { MainPagePager } from '@/components/MainPagePager/MainPagePager';
import { PageBottomBlur } from '@/components/PageBottomBlur/PageBottomBlur';
import { PageTopBlur } from '@/components/PageTopBlur/PageTopBlur';
import { TrackerDetailHost } from '@/components/TrackerDetail/TrackerDetail';
import { WebUpdatePrompt } from '@/components/WebUpdatePrompt/WebUpdatePrompt';
import { useDesktop } from '@/lib/media';
import { pageBounceY, watchScrollBounce } from '@/lib/scrollBounce';
import { PaneGeometryContext, useDetailLayout } from '@/lib/splitView';
import { viewProgress } from '@/lib/trackerTransition';
import { openTrackerId } from '@/lib/trackerView';
// Every signed-in page syncs and sends, whatever it shows. Not from the route's own file, which
// the sign-in page loads too: this opens the account's data.
import '@/lib/collections';

/**
 * How far from the left edge the page column starts on a desktop, beside its dock, in CSS
 * pixels: `--dock-inline-space` in styles.css, less the safe area.
 */
const SIDE_DOCK_SPACE = 104;

/**
 * What every signed-in page shows around its own content: Catch's floating dock, at the
 * bottom of a phone and stood on its side at the left of a desktop (ADR 0008); the swipe
 * pager; and the open tracker's view (`TrackerDetailHost`), in a pane beside the page where
 * the screen splits (`lib/splitView.ts`) and over it where it cannot, whose own dock then takes
 * the phone's.
 */
export function AppShell() {
  const desktop = useDesktop();
  const layout = useDetailLayout(desktop ? SIDE_DOCK_SPACE : 0);
  const trackerOpen = openTrackerId.use() !== null;
  // Over the whole screen, rather than beside the page.
  const covered = trackerOpen && !layout.split;
  useEffect(watchScrollBounce, []);
  // Over the view while it grows or shrinks, as Catch's dock stays over a note, so neither the
  // view nor its card's copy ever covers it.
  const dockZ = useTransform(() => (viewProgress.get() > 0 ? '45' : '40'));
  // What a page needs to glide to its place beside the pane as the column takes its new width.
  const { space, split, detailWidth, shown } = layout;
  const geometry = useMemo(
    () => ({ space, covered: split ? detailWidth : 0, shown }),
    [space, split, detailWidth, shown],
  );
  return (
    <PaneGeometryContext value={geometry}>
      <a
        href="#main-content"
        className="sr-only fixed top-2 left-2 z-[80] rounded-xl bg-popover p-3 focus:not-sr-only"
      >
        Skip to content
      </a>
      {/* Before the column, so its header, the filter panel and a tracker's pane sit over it. */}
      <PageTopBlur />
      <div className="flex min-h-dvh">
        {/*
          The page bounces off its scroll edges by `top`, which leaves its fixed header, the dock
          and their glass on the viewport where a transform would carry them. No transform or
          filter here for the same reason. It takes its width beside a tracker's pane at once, so
          the page lays out once; the page then glides to its place with the pane (`Page`).
        */}
        <motion.div
          data-page-column=""
          className="ml-[var(--dock-inline-space)] flex min-w-0 flex-1 flex-col overflow-x-clip"
          style={{
            position: 'relative',
            top: pageBounceY,
            paddingRight: layout.shown ? layout.detailWidth : 0,
          }}
          // Under a tracker that covers it the page keeps its place but takes no input.
          inert={covered}
        >
          <main
            id="main-content"
            tabIndex={-1}
            className="flex flex-1 flex-col pb-[var(--dock-space)] outline-none md:pb-8"
          >
            <MainPagePager swipe={!desktop && !trackerOpen} covered={covered}>
              <Outlet />
            </MainPagePager>
          </main>
        </motion.div>
      </div>
      {!desktop && <PageBottomBlur />}
      <TrackerDetailHost layout={layout} />
      {desktop ? (
        <SideDock />
      ) : (
        // While a tracker covers the screen, its own dock is this one, in the same glass.
        <motion.div
          style={{ '--dock-z': dockZ, visibility: covered ? 'hidden' : 'visible' } as MotionStyle}
          inert={covered}
        >
          <Dock covered={covered} />
        </motion.div>
      )}
      <SignOutAccountHost />
      <AppUpdatePrompt />
      <WebUpdatePrompt />
    </PaneGeometryContext>
  );
}
