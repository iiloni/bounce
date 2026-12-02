import { Link, Outlet, useRouterState } from '@tanstack/react-router';
import { Activity, ChartColumn, ListChecks, Plus, Settings } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { type ReactElement, type ReactNode, useEffect } from 'react';
import { AccountSwitcher } from '@/components/AccountSwitcher/AccountSwitcher';
import { SignOutAccountHost } from '@/components/AccountSwitcher/SignOutAccountHost';
import { BrandLockup } from '@/components/BrandLockup/BrandLockup';
import { DetailPane } from '@/components/DetailPane/DetailPane';
import { Dock } from '@/components/Dock/Dock';
import { Hint } from '@/components/Hint/Hint';
import { MainPagePager } from '@/components/MainPagePager/MainPagePager';
import { NewTracker } from '@/components/NewTracker/NewTracker';
import { PageBottomBlur } from '@/components/PageBottomBlur/PageBottomBlur';
import { SyncIndicator } from '@/components/SyncIndicator/SyncIndicator';
import { WebUpdatePrompt } from '@/components/WebUpdatePrompt/WebUpdatePrompt';
import { newTrackerOpen, type TabPath } from '@/lib/dockState';
import { haptics } from '@/lib/haptics';
import { useDesktop, useMedia } from '@/lib/media';
import { springs } from '@/lib/motion';
import { pageBounceY, watchScrollBounce } from '@/lib/scrollBounce';
import { detailPane, useDetailLayout } from '@/lib/splitView';
import { cn } from '@/lib/utils';
// Every signed-in page syncs and sends, whatever it shows. Not from the route's own file, which
// the sign-in page loads too: this opens the account's data.
import '@/lib/collections';

const PAGES = [
  { path: '/', label: 'Pulse', icon: Activity },
  { path: '/trackers', label: 'Trackers', icon: ListChecks },
  { path: '/insights', label: 'Insights', icon: ChartColumn },
] as const satisfies ReadonlyArray<{ path: TabPath; label: string; icon: unknown }>;

/** The rail's widths, collapsed to its icons and expanded with their names. */
const RAIL = { collapsed: 80, expanded: 248 };

/**
 * What every signed-in page shows around its own content. A phone has Catch's floating dock
 * and swipe pager; a desktop has Throw's navigation rail, and a pane beside the page for a
 * detail (`lib/splitView.ts`).
 */
export function AppShell() {
  const desktop = useDesktop();
  // Wide enough for the rail to name its pages beside their icons.
  const expanded = useMedia('(width >= 75rem)');
  const layout = useDetailLayout(desktop ? (expanded ? RAIL.expanded : RAIL.collapsed) : 0);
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
        {desktop && <Rail expanded={expanded} />}
        {/*
          The page bounces off its scroll edges by `top`, which leaves its fixed header, the dock
          and their glass on the viewport where a transform would carry them. No transform or
          filter here for the same reason.
        */}
        <motion.div
          data-page-column=""
          className="flex min-w-0 flex-1 flex-col overflow-x-clip"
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
      {!desktop && <Dock />}
      <DetailPane layout={layout} />
      <NewTracker />
      <SignOutAccountHost />
      <WebUpdatePrompt />
    </>
  );
}

/** Throw's navigation rail: the brand, New tracker, the three pages, then the account's. */
function Rail({ expanded }: { expanded: boolean }) {
  const reduced = useReducedMotion();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const creating = newTrackerOpen.use();
  return (
    <motion.aside
      aria-label="Navigation rail"
      data-rail=""
      data-expanded={expanded}
      initial={false}
      animate={{ width: expanded ? RAIL.expanded : RAIL.collapsed }}
      transition={reduced ? { duration: 0 } : { ...springs.smooth, bounce: 0 }}
      className="glass sticky top-0 z-20 flex h-dvh shrink-0 flex-col overflow-visible rounded-none border-y-0 border-l-0 pt-[calc(var(--safe-top)+0.75rem)] pb-[calc(var(--safe-bottom)+0.75rem)] pl-[var(--safe-left)]"
    >
      {/* Inset so the mark sits on the rail's icon column. */}
      <div className="mb-4 flex h-12 items-center overflow-hidden pr-3 pl-[1.875rem]">
        <BrandLockup size="small" />
      </div>
      <div className="px-3">
        <RailItem
          label="New tracker"
          expanded={expanded}
          className="bg-brand font-semibold text-brand-foreground hover:bg-brand/90"
          control={(props) => (
            <button
              {...props}
              type="button"
              aria-haspopup="dialog"
              aria-expanded={creating}
              onClick={() => {
                haptics.toggle();
                newTrackerOpen.set(true);
              }}
            />
          )}
        >
          <Plus className="size-5" aria-hidden />
        </RailItem>
      </div>
      <nav aria-label="Main" className="mt-4 flex flex-1 flex-col gap-1 px-3">
        {PAGES.map((page) => (
          <RailItem
            key={page.path}
            label={page.label}
            expanded={expanded}
            active={pathname === page.path}
            control={(props) => <Link {...props} to={page.path} />}
          >
            <page.icon className="size-5" aria-hidden />
          </RailItem>
        ))}
      </nav>
      <div className="mt-3 flex flex-col gap-2 overflow-hidden px-3">
        <div className={cn('flex', expanded ? 'px-2' : 'justify-center')}>
          <SyncIndicator compact={!expanded} />
        </div>
        <div className={cn('flex', expanded ? 'px-1' : 'justify-center')}>
          <AccountSwitcher />
        </div>
        <RailItem
          label="Settings"
          expanded={expanded}
          active={pathname.startsWith('/settings')}
          control={(props) => <Link {...props} to="/settings/account" />}
        >
          <Settings className="size-5" aria-hidden />
        </RailItem>
      </div>
    </motion.aside>
  );
}

type ControlProps = {
  'aria-label': string;
  'aria-current'?: 'page';
  className: string;
  children: ReactNode;
};

/**
 * One row of the rail: an icon in the rail's column and, while it is expanded, its name. A
 * collapsed rail shows only icons, so each names itself beside the rail.
 */
function RailItem({
  label,
  expanded,
  active = false,
  className,
  children,
  control,
}: {
  label: string;
  expanded: boolean;
  active?: boolean;
  className?: string;
  children: ReactNode;
  control: (props: ControlProps) => ReactElement;
}) {
  const element = control({
    'aria-label': label,
    'aria-current': active ? 'page' : undefined,
    className: cn(
      'relative flex h-12 w-full shrink-0 items-center rounded-2xl px-2 text-left text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring',
      active ? 'bg-accent font-semibold' : 'text-muted-foreground hover:bg-accent/60',
      className,
    ),
    children: (
      <span className="flex min-w-0 flex-1 items-center gap-3 overflow-hidden">
        <span className="flex size-8 shrink-0 items-center justify-center">{children}</span>
        <span
          aria-hidden
          className={cn(
            'min-w-0 truncate whitespace-nowrap transition-opacity duration-150',
            !expanded && 'opacity-0',
          )}
        >
          {label}
        </span>
      </span>
    ),
  });
  return (
    <Hint label={label} side="right" disabled={expanded}>
      {element}
    </Hint>
  );
}
