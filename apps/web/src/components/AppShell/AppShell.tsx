import { Outlet } from '@tanstack/react-router';
import { motion } from 'motion/react';
import { useEffect } from 'react';
import { SignOutAccountHost } from '@/components/AccountSwitcher/SignOutAccountHost';
import { AppUpdatePrompt } from '@/components/AppUpdatePrompt/AppUpdatePrompt';
import { DetailPane } from '@/components/DetailPane/DetailPane';
import { Dock, SideDock } from '@/components/Dock/Dock';
import { MainPagePager } from '@/components/MainPagePager/MainPagePager';
import { NewTracker } from '@/components/NewTracker/NewTracker';
import { PageBottomBlur } from '@/components/PageBottomBlur/PageBottomBlur';
import { WebUpdatePrompt } from '@/components/WebUpdatePrompt/WebUpdatePrompt';
import { newTrackerOpen } from '@/lib/dockState';
import { useDesktop } from '@/lib/media';
import { pageBounceY, watchScrollBounce } from '@/lib/scrollBounce';
import { detailPane, useDetailLayout } from '@/lib/splitView';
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
 * pager; and on a desktop a pane beside the page for a detail (`lib/splitView.ts`).
 */
export function AppShell() {
  const desktop = useDesktop();
  const layout = useDetailLayout(desktop ? SIDE_DOCK_SPACE : 0);
  const creating = newTrackerOpen.use();
  const detailOpen = detailPane.use() !== null;
  useEffect(watchScrollBounce, []);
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
        >
          <main
            id="main-content"
            tabIndex={-1}
            className="flex flex-1 flex-col pb-[var(--dock-space)] outline-none md:pb-8"
          >
            <MainPagePager enabled={!desktop && !creating && !detailOpen}>
              <Outlet />
            </MainPagePager>
          </main>
        </motion.div>
      </div>
      {!desktop && <PageBottomBlur />}
      {desktop ? <SideDock /> : <Dock />}
      <DetailPane layout={layout} />
      <NewTracker />
      <SignOutAccountHost />
      <AppUpdatePrompt />
      <WebUpdatePrompt />
    </>
  );
}
