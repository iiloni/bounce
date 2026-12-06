import { Outlet } from '@tanstack/react-router';
import { type MotionStyle, motion, useTransform } from 'motion/react';
import { useEffect } from 'react';
import { SignOutAccountHost } from '@/components/AccountSwitcher/SignOutAccountHost';
import { Dock, SideDock } from '@/components/Dock/Dock';
import { MainPagePager } from '@/components/MainPagePager/MainPagePager';
import { PageBottomBlur } from '@/components/PageBottomBlur/PageBottomBlur';
import { TrackerDetailHost } from '@/components/TrackerDetail/TrackerDetail';
import { WebUpdatePrompt } from '@/components/WebUpdatePrompt/WebUpdatePrompt';
import { useDesktop } from '@/lib/media';
import { pageBounceY, watchScrollBounce } from '@/lib/scrollBounce';
import { useDetailLayout } from '@/lib/splitView';
import { mainDockFade, viewProgress } from '@/lib/trackerTransition';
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
  const dockFade = useTransform(viewProgress, mainDockFade);
  const dockVisibility = useTransform(() =>
    mainDockFade(viewProgress.get()) === 0 ? 'hidden' : 'visible',
  );
  // Over the view while it grows or shrinks, as Catch's dock stays over a note: the view's own
  // dock takes its place underneath, rather than the view covering it.
  const dockZ = useTransform(() => (viewProgress.get() > 0 ? '45' : '40'));
  return (
    <>
      <a
        href="#main-content"
        className="sr-only fixed top-2 left-2 z-[80] rounded-xl bg-popover p-3 focus:not-sr-only"
      >
        Skip to content
      </a>
      <div className="flex min-h-dvh">
        {/*
          The page bounces off its scroll edges by `top`, which leaves its fixed header, the dock
          and their glass on the viewport where a transform would carry them. No transform or
          filter here for the same reason.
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
            <MainPagePager enabled={!desktop && !trackerOpen}>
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
        // It gives way to the dock of a tracker opening over the screen as the tracker grows. It
        // fades through `dock-fade`, never by opacity here, which would stop its glass blurring.
        <motion.div
          style={
            {
              '--dock-fade': dockFade,
              '--dock-z': dockZ,
              visibility: dockVisibility,
            } as MotionStyle
          }
          inert={covered}
        >
          <Dock />
        </motion.div>
      )}
      <SignOutAccountHost />
      <WebUpdatePrompt />
    </>
  );
}
