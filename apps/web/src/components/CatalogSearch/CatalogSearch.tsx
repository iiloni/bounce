import { Search, SlidersHorizontal, X } from 'lucide-react';
import {
  AnimatePresence,
  motion,
  useIsPresent,
  useReducedMotion,
  useTransform,
} from 'motion/react';
import {
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import {
  ActiveFilters,
  type CatalogFiltersProps,
  filterCount,
  SidebarFilters,
  TabbedFilters,
} from '@/components/CatalogFilters/CatalogFilters';
import { Hint } from '@/components/Hint/Hint';
import { useBackHandler } from '@/lib/backButton';
import { dockScrollProgress } from '@/lib/dockScroll';
import { haptics } from '@/lib/haptics';
import { useDesktop } from '@/lib/media';
import { springs } from '@/lib/motion';
import { usePageSurface } from '@/lib/pageSurface';
import { cn } from '@/lib/utils';
import { FilterCard, keepFocus } from './FilterCard';

export interface CatalogSearchProps extends CatalogFiltersProps {
  search: string;
  onSearch: (search: string) => void;
  /** How many trackers are shown while a search or filter narrows them, otherwise null. */
  matching: number | null;
}

/** The height of the bar's field and button: shorter than the dock, so the two stack calmly. */
const BAR_HEIGHT = 'h-[3.25rem]';

/**
 * Throw's floating search, kept at the foot of the catalog: a glass field and filter button
 * within a thumb's reach, above a phone's dock (dropping into its place as the dock slides
 * away) and at the foot of a desktop page too narrow for the column beside it. The filter
 * button raises a glass card of tabbed sections above the field. Everything chosen narrows the
 * gallery in place. Escape closes the card, then clears the search.
 */
export function CatalogSearchBar(props: CatalogSearchProps) {
  const { view, onChange, tags } = props;
  const desktop = useDesktop();
  const surface = usePageSurface();
  const root = useRef<HTMLElement>(null);
  const [panel, setPanel] = useFilterCard(root);
  const panelId = useId();
  const y = useTransform(() => {
    const progress = desktop ? 0 : dockScrollProgress.get();
    return progress === 0 ? 0 : `calc(${progress} * (var(--dock-height) + 0.5rem))`;
  });

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== 'Escape' || !panel || event.nativeEvent.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    setPanel(false);
    root.current?.querySelector<HTMLElement>('[data-catalog-filter-trigger]')?.focus();
  }

  const chips = filterCount(view, tags) > 0;
  const bar = (
    <motion.div
      data-catalog-search=""
      style={{ x: surface?.x, y }}
      className={cn(
        'pointer-events-none fixed z-30 flex justify-center',
        desktop
          ? 'right-[var(--detail-pane,0px)] bottom-[max(1.5rem,calc(var(--safe-bottom)+0.75rem))] left-[var(--dock-inline-space)] px-6'
          : 'inset-x-0 bottom-[calc(var(--dock-bottom)+var(--dock-height)+0.5rem)] pr-[calc(var(--detail-pane,0px)+max(0.75rem,var(--safe-right)))] pl-[max(0.75rem,var(--safe-left))]',
      )}
    >
      <search
        ref={root}
        aria-label="Search and filter trackers"
        // Before the field's own Escape, which clears it.
        onKeyDownCapture={onKeyDown}
        className="flex w-full max-w-md flex-col"
      >
        <div className="relative">
          {/* Over the gallery, outside the bar's height, so the bar stays where it is. */}
          <div className="absolute inset-x-0 bottom-full">
            <AnimatePresence initial={false}>
              {panel && (
                <FilterCard
                  key="filters"
                  className="mb-2 rounded-[var(--dock-radius)] shadow-[0_10px_30px_-10px_var(--glass-shadow)]"
                >
                  <section
                    id={panelId}
                    aria-label="Group and filter"
                    className="p-2.5 [--catalog-filter-view-max:max(8rem,min(24rem,calc(100dvh-var(--keyboard)-var(--safe-top)-2*var(--dock-height)-14rem)))]"
                  >
                    <TabbedFilters view={view} onChange={onChange} tags={tags} />
                  </section>
                </FilterCard>
              )}
            </AnimatePresence>
          </div>
          <AnimatePresence initial={false}>
            {chips && (
              <Chips key="chips">
                <ActiveFilters view={view} onChange={onChange} tags={tags} nowrap />
              </Chips>
            )}
          </AnimatePresence>
          <div className="pointer-events-auto flex items-end gap-2">
            <SearchField {...props} />
            <FilterButton
              count={filterCount(view, tags)}
              open={panel}
              controls={panelId}
              onToggle={() => setPanel(!panel)}
            />
          </div>
        </div>
      </search>
    </motion.div>
  );
  return surface ? surface.headerHost && createPortal(bar, surface.headerHost) : bar;
}

/** What filters the catalog, on its own glass above the field. Leaving, it is out of reach. */
function Chips({ children }: { children: ReactNode }) {
  const present = useIsPresent();
  const reduced = useReducedMotion();
  return (
    <motion.div
      inert={!present}
      aria-hidden={!present || undefined}
      className="pointer-events-auto overflow-hidden"
      initial={{ height: 0, opacity: 0 }}
      animate={{ height: 'auto', opacity: 1 }}
      exit={{ height: 0, opacity: 0 }}
      transition={reduced ? { duration: 0 } : springs.smooth}
    >
      {/* Taking a filter off leaves the keyboard up, in the field. */}
      <div {...keepFocus} className="glass mb-2 rounded-[1.25rem] px-1.5 py-1">
        {children}
      </div>
    </motion.div>
  );
}

/**
 * Throw's search sidebar, for a page wide enough for a column beside the gallery: every section
 * at once in a calm panel that stays in place as the gallery scrolls, with what filters the
 * catalog and the search field at its foot, as in the floating bar.
 */
export function CatalogSidebar(props: CatalogSearchProps) {
  const { view, onChange, tags } = props;
  return (
    <search
      aria-label="Search and filter trackers"
      data-catalog-sidebar=""
      className="sticky top-[calc(var(--safe-top)+var(--header-height)+5rem)] flex h-[calc(100dvh-var(--safe-top)-var(--header-height)-6.5rem)] max-h-[48rem] w-60 shrink-0 flex-col self-start rounded-[var(--dock-radius)] bg-search-surface"
    >
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pt-3 pb-4">
        <SidebarFilters view={view} onChange={onChange} tags={tags} />
      </div>
      <div className="flex shrink-0 flex-col gap-2 p-2 pt-0">
        <ActiveFilters view={view} onChange={onChange} tags={tags} />
        <SearchField {...props} />
      </div>
    </search>
  );
}

/**
 * The filter card's open state, as Throw's: it closes on a press anywhere outside the search,
 * and on Back.
 */
function useFilterCard(root: RefObject<HTMLElement | null>) {
  const [open, setOpen] = useState(false);
  useBackHandler(open, () => setOpen(false));
  useEffect(() => {
    if (!open) return;
    function away(event: PointerEvent) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  }, [open, root]);
  return [open, setOpen] as const;
}

function SearchField({ search, onSearch, matching }: CatalogSearchProps) {
  const field = useRef<HTMLInputElement>(null);
  const summaryId = useId();
  return (
    <div
      className={cn(
        'glass relative flex w-full min-w-0 items-center gap-2 rounded-[1.125rem] pr-1 pl-3.5 has-[input:focus-visible]:ring-2 has-[input:focus-visible]:ring-ring/70',
        BAR_HEIGHT,
      )}
    >
      <Search className="size-5 shrink-0 text-muted-foreground" aria-hidden />
      <input
        ref={field}
        type="search"
        aria-label="Search trackers"
        aria-describedby={summaryId}
        placeholder="Search trackers"
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="search"
        value={search}
        onChange={(event) => onSearch(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && search) {
            event.preventDefault();
            event.stopPropagation();
            onSearch('');
          }
        }}
        className="h-full min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
      />
      <span
        id={summaryId}
        aria-live="polite"
        className={cn(
          'shrink-0 text-muted-foreground text-xs tabular-nums',
          matching === null && 'sr-only',
          search && 'max-[22rem]:sr-only',
        )}
      >
        <span aria-hidden>
          {matching === null ? '' : matching === 0 ? 'None' : `${matching} shown`}
        </span>
        <span className="sr-only">
          {matching === null
            ? ''
            : `${matching} ${matching === 1 ? 'tracker matches' : 'trackers match'}`}
        </span>
      </span>
      {search && (
        <Hint label="Clear search">
          <motion.button
            type="button"
            aria-label="Clear search"
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => {
              onSearch('');
              field.current?.focus();
            }}
            whileTap={{ scale: 0.88 }}
            transition={springs.snappy}
            className="flex size-11 shrink-0 items-center justify-center rounded-[0.875rem] bg-foreground/[0.07] outline-none focus-visible:ring-2 focus-visible:ring-ring/70"
          >
            <X className="size-4" aria-hidden />
          </motion.button>
        </Hint>
      )}
    </div>
  );
}

/** Throw's filter button, with a count of the filters on while any are. */
function FilterButton({
  count,
  open,
  controls,
  onToggle,
}: {
  count: number;
  open: boolean;
  controls: string;
  onToggle: () => void;
}) {
  const label = 'Group and filter';
  return (
    <Hint label={count ? `${label} (${count} on)` : label}>
      <motion.button
        type="button"
        aria-label={count ? `${label}, ${count} on` : label}
        aria-expanded={open}
        aria-controls={open ? controls : undefined}
        data-catalog-filter-trigger=""
        // The field keeps focus, and a phone its keyboard.
        onPointerDown={(event) => event.preventDefault()}
        onClick={() => {
          haptics.toggle();
          onToggle();
        }}
        whileTap={{ scale: 0.88 }}
        transition={springs.snappy}
        className={cn(
          'glass relative flex aspect-square shrink-0 items-center justify-center rounded-[1.125rem] outline-none transition-colors duration-300 focus-visible:ring-2 focus-visible:ring-ring/70',
          BAR_HEIGHT,
          open || count ? 'text-brand' : 'text-foreground',
        )}
      >
        <SlidersHorizontal className="size-6" strokeWidth={2.25} aria-hidden />
        {count > 0 && (
          <span
            aria-hidden
            className="absolute top-1.5 right-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-brand px-1 font-semibold text-[0.625rem] text-brand-foreground tabular-nums"
          >
            {count}
          </span>
        )}
      </motion.button>
    </Hint>
  );
}
