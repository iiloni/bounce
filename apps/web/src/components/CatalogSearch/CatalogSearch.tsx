import { Search, SlidersHorizontal, X } from 'lucide-react';
import {
  AnimatePresence,
  motion,
  useIsPresent,
  useMotionValueEvent,
  useReducedMotion,
  useTransform,
} from 'motion/react';
import {
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import {
  ActiveFilters,
  type CatalogFiltersProps,
  SidebarFilters,
  TabbedFilters,
} from '@/components/CatalogFilters/CatalogFilters';
import { Hint } from '@/components/Hint/Hint';
import { PageColumnLayer } from '@/components/PageColumnLayer/PageColumnLayer';
import { useBackHandler } from '@/lib/backButton';
import { filterCount } from '@/lib/catalog';
import { dockScrollProgress } from '@/lib/dockScroll';
import {
  FILTER_PANEL_ID,
  FILTER_PANEL_WIDTH,
  filterPanelReveal,
  useFilterPanelReveal,
} from '@/lib/filterPanel';
import { haptics } from '@/lib/haptics';
import { curves, springs } from '@/lib/motion';
import { usePageSurface } from '@/lib/pageSurface';
import { cn } from '@/lib/utils';
import { FilterCard, keepFocus } from './FilterCard';

export interface CatalogSearchProps extends CatalogFiltersProps {
  search: string;
  onSearch: (search: string) => void;
  /** How many trackers are shown while a search or filter narrows them, otherwise null. */
  matching: number | null;
}

/**
 * Portals fixed UI beside the page's header, so it moves with the page as the pager turns, in a
 * layer that cuts it off where it leaves the page column (`PageColumnLayer`).
 */
function OnPageSurface({ className, children }: { className?: string; children: ReactNode }) {
  const surface = usePageSurface();
  const layer = <PageColumnLayer className={className}>{children}</PageColumnLayer>;
  if (!surface) return layer;
  return surface.headerHost && createPortal(layer, surface.headerHost);
}

/**
 * Throw's floating search, for a phone: a glass field and filter button within a thumb's reach,
 * above the dock, dropping into its place as the dock slides away. The filter button raises a
 * glass card of tabbed sections above the field, and what filters the catalog sits on glass
 * between them. Everything chosen narrows the gallery in place. Escape closes the card, then
 * clears the search.
 */
export function CatalogSearchBar(props: CatalogSearchProps) {
  const { view, onChange, tags } = props;
  const surface = usePageSurface();
  const root = useRef<HTMLElement>(null);
  const [panel, setPanel] = useFilterCard(root);
  const panelId = useId();
  const y = useTransform(() => {
    const progress = dockScrollProgress.get();
    return progress === 0 ? 0 : `calc(${progress} * (var(--dock-height) + 0.5rem))`;
  });

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== 'Escape' || !panel || event.nativeEvent.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    setPanel(false);
    root.current?.querySelector<HTMLElement>('[data-catalog-filter-trigger]')?.focus();
  }

  const count = filterCount(view, tags);
  return (
    <OnPageSurface>
      <motion.div
        data-catalog-search=""
        style={{ x: surface?.x, y }}
        className="pointer-events-none absolute inset-x-0 bottom-[calc(var(--dock-bottom)+var(--dock-height)+0.5rem)] flex justify-center pr-[max(0.75rem,var(--safe-right))] pl-[max(0.75rem,var(--safe-left))]"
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
                      className="p-3 [--catalog-filter-view-max:max(8rem,min(24rem,calc(100dvh-var(--keyboard)-var(--safe-top)-2*var(--dock-height)-14rem)))]"
                    >
                      <TabbedFilters {...props} />
                    </section>
                  </FilterCard>
                )}
              </AnimatePresence>
            </div>
            <Chips show={count > 0} className="pointer-events-auto mb-2">
              <ActiveFilters view={view} onChange={onChange} tags={tags} />
            </Chips>
            <div className="pointer-events-auto flex items-end gap-2">
              <SearchField {...props} />
              <FilterButton
                count={count}
                open={panel}
                controls={panelId}
                onToggle={() => setPanel(!panel)}
              />
            </div>
          </div>
        </search>
      </motion.div>
    </OnPageSurface>
  );
}

/**
 * Throw's search sidebar, for a desktop: a full-height glass card that opens beside the dock from
 * its filter button, with every section at once, what filters the catalog on glass at its foot
 * and the search field below. Escape clears the search, then closes the panel, which also takes
 * its search away; the filters stay, counted on the dock's button.
 *
 * It comes in on `filterPanelReveal`, which the page and its header follow as they make room
 * (`useFilterPanelShift`), so the three move as one. It moves on transform and opacity alone, and
 * the opacity is the glass's own: a fading ancestor would cut its blur off from the page behind
 * until the fade ended, and the blur then popped in. Leaving, it is out of reach.
 */
export function CatalogFilterPanel({
  open,
  onClose,
  ...props
}: CatalogSearchProps & { open: boolean; onClose: () => void }) {
  const { view, onChange, tags, search, onSearch } = props;
  const surface = usePageSurface();
  const reduced = useReducedMotion();
  const field = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLElement>(null);
  useFilterPanelReveal(open);
  const [shown, setShown] = useState(() => filterPanelReveal.get() > 0);
  useMotionValueEvent(filterPanelReveal, 'change', (reveal) => setShown(reveal > 0));
  const opacity = useTransform(filterPanelReveal, [0, 0.6], [0, 1]);
  const x = useTransform(filterPanelReveal, (reveal) => (reduced ? 0 : (reveal - 1) * 24));
  const scale = useTransform(filterPanelReveal, (reveal) => (reduced ? 1 : 0.96 + reveal * 0.04));

  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => field.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, [open]);

  // Closed from elsewhere, as the dock's button does, focus inside goes back to that button
  // rather than to nothing as the panel turns inert.
  useLayoutEffect(() => {
    if (!open && panel.current?.contains(document.activeElement)) focusTrigger();
  }, [open]);

  function close() {
    onSearch('');
    onClose();
    focusTrigger();
  }

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    if (search) onSearch('');
    else close();
  }

  if (!open && !shown) return null;
  return (
    // It stands 0.75rem from the dock, a little before the column starts, so it is cut off at the
    // dock instead.
    <OnPageSurface className="left-[calc(var(--side-dock-left)+var(--side-dock-width))]">
      <motion.div
        data-catalog-filter-panel=""
        style={{ x: surface?.x, width: FILTER_PANEL_WIDTH }}
        className="pointer-events-none absolute top-[calc(var(--safe-top)+0.75rem)] bottom-[calc(var(--safe-bottom)+0.75rem)] left-3 flex"
      >
        <motion.search
          ref={panel}
          id={FILTER_PANEL_ID}
          aria-label="Search and filter trackers"
          onKeyDown={onKeyDown}
          inert={!open}
          style={{ opacity, x, scale, transformOrigin: 'left center' }}
          className={cn(
            'glass flex min-h-0 w-full flex-col rounded-[var(--dock-radius)] px-3 pt-4 pb-3',
            open && 'pointer-events-auto',
          )}
        >
          {/* The sections scroll, fading under the panel's edges; the field stays below. */}
          <div className="-mx-3 min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-6 [mask-image:linear-gradient(to_bottom,transparent,black_0.75rem,black_calc(100%-1.5rem),transparent)] [scrollbar-width:thin]">
            <SidebarFilters {...props} />
          </div>
          <div className="shrink-0 pt-2">
            <Chips show={filterCount(view, tags) > 0} className="mb-3">
              <ActiveFilters view={view} onChange={onChange} tags={tags} />
            </Chips>
            <SearchField {...props} large inputRef={field} onClose={close} />
          </div>
        </motion.search>
      </motion.div>
    </OnPageSurface>
  );
}

/** Focus goes back to the dock's button that opened the panel. */
function focusTrigger() {
  document.querySelector<HTMLElement>('[data-filter-panel-trigger]')?.focus();
}

/** What filters the catalog, on its own glass, as Throw's are. Leaving, it is out of reach. */
function Chips({
  show,
  className,
  children,
}: {
  show: boolean;
  className?: string;
  children: ReactNode;
}) {
  const reduced = useReducedMotion();
  return (
    <AnimatePresence initial={false}>
      {show && (
        <ChipsCard key="chips" reduced={!!reduced} className={className}>
          {children}
        </ChipsCard>
      )}
    </AnimatePresence>
  );
}

function ChipsCard({
  reduced,
  className,
  children,
}: {
  reduced: boolean;
  className?: string;
  children: ReactNode;
}) {
  const present = useIsPresent();
  // The height has no bounce, which the clip would cut off, and folds shut without settling
  // below zero. The fade is the glass's own, as the panel's is, so its blur never pops in.
  const resize = reduced ? { duration: 0 } : present ? springs.pane : curves.fold;
  const fade = reduced ? { duration: 0 } : curves.fade;
  return (
    <motion.div
      inert={!present}
      aria-hidden={!present || undefined}
      className="overflow-hidden"
      initial={{ height: 0 }}
      animate={{ height: 'auto' }}
      exit={{ height: 0 }}
      transition={resize}
    >
      {/* Taking a filter off leaves the keyboard up, in the field. */}
      <motion.div
        {...keepFocus}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={fade}
        className={cn('glass rounded-[1.25rem] px-2.5 py-2', className)}
      >
        {children}
      </motion.div>
    </motion.div>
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

/**
 * Throw's glass search field. On a phone its X clears what is typed; in the desktop's panel,
 * which is `large` as Throw's sidebar field is, it closes the panel.
 */
function SearchField({
  search,
  onSearch,
  matching,
  large = false,
  inputRef,
  onClose,
}: Pick<CatalogSearchProps, 'search' | 'onSearch' | 'matching'> & {
  large?: boolean;
  inputRef?: Ref<HTMLInputElement>;
  onClose?: () => void;
}) {
  const ownRef = useRef<HTMLInputElement>(null);
  const field = inputRef ?? ownRef;
  const summaryId = useId();
  const summary = matching === null ? '' : matching === 0 ? 'None' : `${matching} matching`;
  return (
    <div
      className={cn(
        'glass relative flex w-full min-w-0 items-center gap-2 pr-1.5 has-[input:focus-visible]:ring-2 has-[input:focus-visible]:ring-ring/70',
        large
          ? 'h-[var(--dock-height)] rounded-[var(--dock-radius)] pl-4'
          : 'h-[3.25rem] rounded-[1.125rem] pl-3.5',
      )}
    >
      <Search className={cn('shrink-0', large ? 'size-6' : 'size-5')} aria-hidden />
      <input
        ref={field}
        type="search"
        aria-label="Search trackers"
        aria-describedby={summaryId}
        placeholder={large ? 'Search' : 'Search trackers'}
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="search"
        value={search}
        onChange={(event) => onSearch(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && search && !onClose) {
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
        )}
      >
        <span aria-hidden>{summary}</span>
        <span className="sr-only">
          {matching === null
            ? ''
            : `${matching} ${matching === 1 ? 'tracker matches' : 'trackers match'}`}
        </span>
      </span>
      {(onClose || search) && (
        <Hint label={onClose ? 'Close search' : 'Clear search'}>
          <motion.button
            type="button"
            aria-label={onClose ? 'Close search' : 'Clear search'}
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => {
              if (onClose) return onClose();
              onSearch('');
              ownRef.current?.focus();
            }}
            whileTap={{ scale: 0.88 }}
            transition={springs.snappy}
            className={cn(
              'flex shrink-0 items-center justify-center bg-foreground/[0.08] outline-none focus-visible:ring-2 focus-visible:ring-ring/70',
              large
                ? 'size-[3.25rem] rounded-[calc(var(--dock-radius)-0.375rem)]'
                : 'size-11 rounded-[0.875rem]',
            )}
          >
            <X className={large ? 'size-5' : 'size-4'} aria-hidden />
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
          'glass relative flex aspect-square h-[3.25rem] shrink-0 items-center justify-center rounded-[1.125rem] outline-none transition-colors duration-300 focus-visible:ring-2 focus-visible:ring-ring/70',
          open || count ? 'text-brand' : 'text-foreground',
        )}
      >
        <SlidersHorizontal className="size-6" strokeWidth={2.25} aria-hidden />
        {count > 0 && <CountBadge count={count} />}
      </motion.button>
    </Hint>
  );
}

/** How many filters are on, at a filter button's corner. */
export function CountBadge({ count }: { count: number }) {
  return (
    <span
      aria-hidden
      className="absolute top-1.5 right-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-brand px-1 font-semibold text-[0.625rem] text-brand-foreground tabular-nums"
    >
      {count}
    </span>
  );
}
