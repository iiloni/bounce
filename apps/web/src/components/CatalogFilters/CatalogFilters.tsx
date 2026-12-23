import { energySchema, type Tag } from '@bounce/shared';
import {
  Check,
  ChevronRight,
  Clock,
  Layers,
  type LucideIcon,
  Search,
  Tags,
  X,
  Zap,
} from 'lucide-react';
import { AnimatePresence, animate, motion, useIsPresent, useReducedMotion } from 'motion/react';
import {
  forwardRef,
  type ReactNode,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { z } from 'zod';
import { SegmentedTabs } from '@/components/SegmentedTabs/SegmentedTabs';
import { TagBadge } from '@/components/TagBadge/TagBadge';
import { TagIcon } from '@/components/TagIcon/TagIcon';
import { TagTree } from '@/components/TagTree/TagTree';
import { useCollapsedTags } from '@/components/TagTree/useCollapsedTags';
import {
  type CatalogView,
  chosenTags,
  DEFAULT_CATALOG_VIEW,
  DURATION_BAND_NAMES,
  DURATION_BANDS,
  type FacetCounts,
  type Grouping,
  NO_FILTERS,
  type TagMatch,
} from '@/lib/catalog';
import { haptics } from '@/lib/haptics';
import { springs } from '@/lib/motion';
import { usePersistentState } from '@/lib/storage';
import { indexTagTree } from '@/lib/tagTree';
import { ENERGY_NAMES } from '@/lib/trackerText';
import { cn } from '@/lib/utils';

const GROUPINGS: { value: Grouping; label: string }[] = [
  { value: 'tag', label: 'Tag' },
  { value: 'scheduleType', label: 'Schedule' },
  { value: 'priority', label: 'Priority' },
];

export interface CatalogFiltersProps {
  view: CatalogView;
  onChange: (changes: Partial<CatalogView>) => void;
  /** The home's tags in tree order. */
  tags: readonly Tag[];
  /** How many trackers each option would leave. */
  counts: FacetCounts;
}

const trackersLabel = (count: number) => `${count} ${count === 1 ? 'tracker' : 'trackers'}`;

const chipBase =
  'flex h-11 md:h-9 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-xl px-3 text-sm font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring';
/** Throw's toggle chip, filled while it is chosen. */
function chip(pressed: boolean) {
  return cn(
    chipBase,
    pressed
      ? 'bg-foreground text-background'
      : 'bg-foreground/[0.06] text-foreground/80 hover:bg-foreground/[0.1]',
  );
}

/** `values` with `value` turned on or off, in `order`. */
function toggled<T>(values: readonly T[], value: T, order: readonly T[]) {
  const on = !values.includes(value);
  return order.filter((each) => (each === value ? on : values.includes(each)));
}

/**
 * A few mutually exclusive choices, with Throw's pill sliding under the chosen one. The pill
 * springs its own offset rather than a shared layout animation, so it stays put while the card
 * around it moves or resizes.
 */
function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  const reduced = useReducedMotion();
  const index = Math.max(
    0,
    options.findIndex((option) => option.value === value),
  );
  return (
    <fieldset className="relative flex rounded-xl bg-foreground/[0.05] p-1">
      <legend className="sr-only">{label}</legend>
      <motion.span
        aria-hidden
        className="pointer-events-none absolute top-1 bottom-1 left-1 segment-chosen rounded-lg [--segment-light:var(--background)]"
        style={{ width: `calc((100% - 0.5rem) / ${options.length})` }}
        initial={false}
        animate={{ x: `${index * 100}%` }}
        transition={reduced ? { duration: 0 } : springs.snappy}
      />
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          onClick={() => {
            if (value === option.value) return;
            haptics.selection();
            onChange(option.value);
          }}
          className="relative flex h-11 min-w-0 flex-1 items-center justify-center rounded-lg px-2 font-medium text-sm md:h-9 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        >
          <span className="truncate">{option.label}</span>
        </button>
      ))}
    </fieldset>
  );
}

function GroupControls({ view, onChange }: Pick<CatalogFiltersProps, 'view' | 'onChange'>) {
  return (
    <Choice
      label="Group by"
      value={view.groupBy}
      options={GROUPINGS}
      onChange={(groupBy) => onChange({ groupBy })}
    />
  );
}

function EnergyControls({ view, onChange, counts }: CatalogFiltersProps) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {energySchema.options.map((energy) => {
        const on = view.energy.includes(energy);
        const count = counts.energy.get(energy) ?? 0;
        return (
          <button
            key={energy}
            type="button"
            aria-label={`${ENERGY_NAMES[energy]} energy, ${trackersLabel(count)}`}
            aria-pressed={on}
            onClick={() => {
              haptics.selection();
              onChange({ energy: toggled(view.energy, energy, energySchema.options) });
            }}
            className={chip(on)}
          >
            {ENERGY_NAMES[energy]}
            <span className="text-xs tabular-nums opacity-60">{count}</span>
          </button>
        );
      })}
    </div>
  );
}

function DurationControls({ view, onChange, counts }: CatalogFiltersProps) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {DURATION_BANDS.map((band) => {
        const on = view.duration.includes(band);
        const count = counts.duration.get(band) ?? 0;
        return (
          <button
            key={band}
            type="button"
            aria-label={`${DURATION_BAND_NAMES[band]}, ${trackersLabel(count)}`}
            aria-pressed={on}
            onClick={() => {
              haptics.selection();
              onChange({ duration: toggled(view.duration, band, DURATION_BANDS) });
            }}
            className={chip(on)}
          >
            {DURATION_BAND_NAMES[band]}
            <span className="text-xs tabular-nums opacity-60">{count}</span>
          </button>
        );
      })}
    </div>
  );
}

function toggleTag(view: CatalogView, onChange: CatalogFiltersProps['onChange'], id: string) {
  haptics.selection();
  onChange({
    tagIds: view.tagIds.includes(id)
      ? view.tagIds.filter((each) => each !== id)
      : [...view.tagIds, id],
  });
}

/** Throw's Any / All toggle, once more than one tag is chosen. */
function TagMatchControl({
  match,
  onChange,
  compact = false,
}: {
  match: TagMatch;
  onChange: (match: TagMatch) => void;
  compact?: boolean;
}) {
  const isPresent = useIsPresent();
  const reduced = useReducedMotion();
  return (
    <motion.div
      inert={!isPresent}
      aria-hidden={!isPresent}
      className="shrink-0 overflow-hidden"
      initial={{ width: 0, opacity: 0 }}
      animate={{ width: 'auto', opacity: 1 }}
      exit={{ width: 0, opacity: 0 }}
      transition={reduced ? { duration: 0 } : springs.smooth}
    >
      <fieldset className={cn('flex items-center justify-end', compact ? 'h-7' : 'ml-2 h-11 w-26')}>
        <legend className="sr-only">Match tags</legend>
        <div
          className={cn(
            'relative flex',
            compact ? 'rounded-lg bg-foreground/[0.06] p-0.5' : 'px-1',
          )}
        >
          {!compact && (
            <span
              aria-hidden
              className="absolute inset-x-0 inset-y-0.5 rounded-xl bg-foreground/5"
            />
          )}
          <motion.span
            aria-hidden
            className={cn(
              'pointer-events-none absolute',
              compact
                ? 'inset-y-0.5 left-0.5 w-10 segment-chosen rounded-md [--segment-light:var(--background)]'
                : 'inset-y-1 left-1 w-12 rounded-lg bg-foreground/[0.08] shadow-[inset_0_1px_0_var(--glass-highlight)]',
            )}
            initial={false}
            animate={{ x: match === 'all' ? '100%' : '0%' }}
            transition={reduced ? { duration: 0 } : springs.snappy}
          />
          {(['any', 'all'] as const).map((value) => (
            <button
              key={value}
              type="button"
              aria-label={value === 'any' ? 'Any tag' : 'All tags'}
              aria-pressed={match === value}
              onPointerDown={compact ? undefined : (event) => event.preventDefault()}
              onClick={() => {
                haptics.selection();
                onChange(value);
              }}
              className={cn(
                'relative flex items-center justify-center font-medium text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
                compact ? 'h-6 w-10 rounded-md' : 'h-11 w-12 rounded-lg px-2',
              )}
            >
              <span className="relative">{value === 'any' ? 'Any' : 'All'}</span>
            </button>
          ))}
        </div>
      </fieldset>
    </motion.div>
  );
}

const filterTabSchema = z.enum(['group', 'tags', 'energy', 'duration']);
type FilterTab = z.infer<typeof filterTabSchema>;
const TAB_ORDER: FilterTab[] = ['group', 'tags', 'energy', 'duration'];
/** The device remembers the section last open, as Throw's board does. */
export const FILTER_TAB_KEY = 'bounce-catalog-filter-tab';

/** A tab's icon, with a dot while what it holds narrows or groups the catalog. */
function TabIcon({ icon: Icon, active }: { icon: LucideIcon; active: boolean }) {
  return (
    <span className="relative">
      <Icon className="size-4" aria-hidden />
      {active && (
        <span aria-hidden className="absolute -top-0.5 -right-1 size-1.5 rounded-full bg-brand" />
      )}
    </span>
  );
}

/**
 * The grouping and filters one section at a time over Throw's tabs at the foot of the card that
 * rises above a phone's search field: Group, Tags, Energy and Duration. Each choice applies at
 * once; the section last open is remembered on the device.
 */
export function TabbedFilters(props: CatalogFiltersProps) {
  const { view, onChange, tags, counts } = props;
  const ids = useId();
  const [chosenTab, setTab] = usePersistentState(FILTER_TAB_KEY, filterTabSchema, 'group');
  // A home without tags has no Tags section.
  const tab = chosenTab === 'tags' && tags.length === 0 ? 'group' : chosenTab;
  const [direction, setDirection] = useState(1);
  const selected = new Set(view.tagIds);
  function selectTab(next: FilterTab | null) {
    if (!next || next === tab) return;
    haptics.selection();
    setDirection(TAB_ORDER.indexOf(next) > TAB_ORDER.indexOf(tab) ? 1 : -1);
    setTab(next);
  }
  const tabId = (value: FilterTab) => `${ids}-${value}-tab`;
  const viewId = (value: FilterTab) => `${ids}-${value}`;
  return (
    <div className="flex min-h-0 flex-col gap-2">
      <FilterTabContents tab={tab}>
        <AnimatePresence initial={false} custom={direction}>
          <FilterTabView
            key={tab}
            id={viewId(tab)}
            labelledBy={tabId(tab)}
            direction={direction}
            scroll={tab !== 'tags'}
          >
            {tab === 'group' && <GroupControls view={view} onChange={onChange} />}
            {tab === 'energy' && <EnergyControls {...props} />}
            {tab === 'duration' && <DurationControls {...props} />}
            {tab === 'tags' && (
              <TagTree
                tags={tags}
                searchPosition="bottom"
                searchAccessory={(focused) => (
                  <AnimatePresence initial={false}>
                    {chosenTags(view, tags).length > 1 && !focused && (
                      <TagMatchControl
                        match={view.match}
                        onChange={(match) => onChange({ match })}
                      />
                    )}
                  </AnimatePresence>
                )}
                // The tree scrolls; its search stays put below it.
                className="max-h-[clamp(6rem,calc(var(--catalog-filter-view-max,24rem)-3.5rem),20rem)]"
                renderTag={(tag, path) => (
                  <label className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-xl px-2 hover:bg-foreground/5">
                    <span
                      data-color={path[0]?.color ?? undefined}
                      className={path[0]?.color ? 'text-tint-accent' : 'text-muted-foreground'}
                    >
                      <TagIcon name={path[0]?.icon} className="size-4" />
                    </span>
                    <span className="min-w-0 flex-1 truncate text-sm">{tag.name}</span>
                    <span className="text-muted-foreground text-xs tabular-nums">
                      {counts.tags.get(tag.id) ?? 0}
                    </span>
                    <input
                      type="checkbox"
                      aria-label={path.map((item) => item.name).join(' / ')}
                      checked={selected.has(tag.id)}
                      onChange={() => toggleTag(view, onChange, tag.id)}
                      className="size-4 shrink-0 accent-brand"
                    />
                  </label>
                )}
              />
            )}
          </FilterTabView>
        </AnimatePresence>
      </FilterTabContents>
      <SegmentedTabs<FilterTab>
        label="Filter type"
        value={tab}
        onValueChange={selectTab}
        options={[
          {
            value: 'group',
            id: tabId('group'),
            controls: viewId('group'),
            label: 'Group',
            icon: <TabIcon icon={Layers} active={view.groupBy !== DEFAULT_CATALOG_VIEW.groupBy} />,
          },
          {
            value: 'tags',
            id: tabId('tags'),
            controls: viewId('tags'),
            label: 'Tags',
            icon: <TabIcon icon={Tags} active={chosenTags(view, tags).length > 0} />,
            hidden: tags.length === 0,
          },
          {
            value: 'energy',
            id: tabId('energy'),
            controls: viewId('energy'),
            label: 'Energy',
            icon: <TabIcon icon={Zap} active={view.energy.length > 0} />,
          },
          {
            value: 'duration',
            id: tabId('duration'),
            controls: viewId('duration'),
            label: 'Duration',
            icon: <TabIcon icon={Clock} active={view.duration.length > 0} />,
          },
        ]}
      />
    </div>
  );
}

/**
 * Throw's filter tab surface: it springs between the sections' heights as the tab changes, and
 * otherwise follows its content (a branch of the tag tree opening) without animating.
 */
function FilterTabContents({ children, tab }: { children: ReactNode; tab: FilterTab }) {
  const surfaceRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const previousHeight = useRef(0);
  const reducedMotion = useReducedMotion();
  useLayoutEffect(() => {
    const content = contentRef.current;
    if (!content) return;
    const measure = () => {
      previousHeight.current = content.offsetHeight;
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(content);
    return () => observer.disconnect();
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a tab change is the resize trigger
  useLayoutEffect(() => {
    const surface = surfaceRef.current;
    const content = contentRef.current;
    if (!surface || !content) return;
    const from = surface.style.height
      ? surface.getBoundingClientRect().height
      : previousHeight.current;
    const to = content.offsetHeight;
    previousHeight.current = to;
    if (!from || from === to || reducedMotion) {
      surface.style.removeProperty('height');
      return;
    }
    let cancelled = false;
    // No bounce: the surface clips, so dipping below the new height would cut off the top.
    const animation = animate(surface, { height: [from, to] }, springs.pane);
    void animation.then(() => {
      if (!cancelled) surface.style.removeProperty('height');
    });
    return () => {
      cancelled = true;
      animation.stop();
    };
  }, [tab, reducedMotion]);
  return (
    <div ref={surfaceRef} className="flex min-h-0 flex-col justify-end overflow-hidden">
      <div ref={contentRef} className="relative shrink-0">
        {children}
      </div>
    </div>
  );
}

/** One section, sliding in from the side of its tab while the last one slides out. */
function FilterTabView({
  children,
  id,
  labelledBy,
  direction,
  scroll,
}: {
  children: ReactNode;
  id: string;
  labelledBy: string;
  direction: number;
  /** Whether the section scrolls as a whole; the tags section scrolls only its tree. */
  scroll: boolean;
}) {
  const isPresent = useIsPresent();
  const reducedMotion = useReducedMotion();
  return (
    <motion.section
      id={id}
      role="tabpanel"
      aria-labelledby={labelledBy}
      inert={!isPresent}
      aria-hidden={!isPresent}
      custom={direction}
      variants={{
        enter: (travel: number) => ({ x: reducedMotion ? 0 : travel * 40, opacity: 0 }),
        shown: { x: 0, opacity: 1 },
        leave: (travel: number) => ({ x: reducedMotion ? 0 : -travel * 40, opacity: 0 }),
      }}
      initial="enter"
      animate="shown"
      exit="leave"
      transition={reducedMotion ? { duration: 0 } : springs.smooth}
      className={cn(
        'flex max-h-[var(--catalog-filter-view-max,24rem)] flex-col',
        scroll ? 'overflow-y-auto overscroll-contain' : 'overflow-hidden',
        !isPresent && 'absolute inset-x-0 bottom-0',
      )}
    >
      {children}
    </motion.section>
  );
}

/** One quiet section of the panel's controls, Throw's. */
function FilterSection({
  title,
  accessory,
  children,
}: {
  title: string;
  accessory?: ReactNode;
  children: ReactNode;
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <div className="flex min-h-7 items-center justify-between gap-2 px-1">
        <h2 id={headingId} className="font-medium text-muted-foreground text-xs tracking-[0.01em]">
          {title}
        </h2>
        {accessory}
      </div>
      {children}
    </section>
  );
}

/**
 * Every section at once, for the desktop's panel, as Throw's search sidebar has them: Group by,
 * Energy, Duration and the tags, which flow in the panel's own scroller rather than a nested one.
 */
export function SidebarFilters(props: CatalogFiltersProps) {
  const { view, onChange, tags } = props;
  return (
    <div className="flex flex-col gap-6">
      <FilterSection title="Group by">
        <GroupControls view={view} onChange={onChange} />
      </FilterSection>
      <FilterSection title="Energy">
        <EnergyControls {...props} />
      </FilterSection>
      <FilterSection title="Duration">
        <DurationControls {...props} />
      </FilterSection>
      {tags.length > 0 && <InlineTagsSection {...props} />}
    </div>
  );
}

/** Show a quiet Find tags field once a home has this many tags. */
const INLINE_TAG_SEARCH_MIN = 9;

/**
 * Throw's calm inline tag tree: full-width toggle pills in their roots' colors, a collapsible
 * hierarchy, how many trackers each would leave, and Any / All in the heading once more than one
 * is chosen.
 */
function InlineTagsSection({ view, onChange, tags, counts }: CatalogFiltersProps) {
  const [collapsed, toggleCollapsed] = useCollapsedTags();
  const [search, setSearch] = useState('');
  const reduced = useReducedMotion();
  const query = search.trim().toLowerCase();
  const index = useMemo(() => indexTagTree(tags), [tags]);
  const hasHierarchy = useMemo(() => tags.some((tag) => tag.parentId !== null), [tags]);
  const selected = new Set(view.tagIds);
  const rows = index.visibleRows(query, collapsed);
  const visibleIds = new Set(rows.map(({ tag }) => tag.id));

  return (
    <FilterSection
      title="Tags"
      accessory={
        <AnimatePresence initial={false}>
          {chosenTags(view, tags).length > 1 && (
            <TagMatchControl compact match={view.match} onChange={(match) => onChange({ match })} />
          )}
        </AnimatePresence>
      }
    >
      {tags.length >= INLINE_TAG_SEARCH_MIN && (
        <div className="relative flex items-center">
          <Search
            className="pointer-events-none absolute left-3 size-3.5 text-muted-foreground"
            aria-hidden
          />
          <input
            type="search"
            aria-label="Find tags"
            placeholder="Find tags"
            autoComplete="off"
            spellCheck={false}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Escape' || !search) return;
              event.preventDefault();
              event.stopPropagation();
              setSearch('');
            }}
            className="h-9 w-full rounded-xl border border-foreground/[0.08] bg-foreground/[0.04] pr-8 pl-8.5 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-search-cancel-button]:hidden"
          />
          {search && (
            <button
              type="button"
              aria-label="Clear tag search"
              onClick={() => setSearch('')}
              className="absolute right-1.5 flex size-6 items-center justify-center rounded-lg text-muted-foreground outline-none hover:bg-foreground/[0.06] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="size-3.5" aria-hidden />
            </button>
          )}
        </div>
      )}
      <div className="flex flex-col gap-0.5">
        <AnimatePresence initial={false}>
          {rows.map(({ tag, depth }) => {
            const path = index.pathFor(tag.id);
            const hasChildren = index.hasChildren(tag.id);
            const expanded = !!query || !collapsed.has(tag.id);
            const on = selected.has(tag.id);
            const rootColor = path[0]?.color ?? null;
            const count = counts.tags.get(tag.id) ?? 0;
            const pathLabel = path.map((item) => item.name).join(' / ');
            return (
              <InlineTagRow key={tag.id} reduced={!!reduced}>
                <div
                  className="relative flex items-center gap-0.5"
                  style={hasHierarchy ? { paddingLeft: `${Math.min(depth, 6) * 14}px` } : undefined}
                >
                  {hasHierarchy && (
                    <span aria-hidden className="pointer-events-none absolute inset-0">
                      {path
                        .slice(0, Math.min(path.length - 1, 6))
                        .map((ancestor, level) =>
                          visibleIds.has(ancestor.id) ? (
                            <span
                              key={ancestor.id}
                              className="absolute inset-y-0 border-foreground/12 border-l"
                              style={{ left: `${13 + level * 14}px` }}
                            />
                          ) : null,
                        )}
                    </span>
                  )}
                  {hasHierarchy &&
                    (hasChildren ? (
                      <button
                        type="button"
                        aria-label={`${expanded ? 'Collapse' : 'Expand'} ${tag.name}`}
                        aria-expanded={expanded}
                        disabled={!!query}
                        onClick={() => toggleCollapsed(tag.id)}
                        className="flex size-7 shrink-0 items-center justify-center rounded-lg text-muted-foreground outline-none hover:bg-foreground/[0.06] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"
                      >
                        <motion.span
                          className="flex size-3.5 items-center justify-center"
                          initial={false}
                          animate={{ rotate: expanded ? 90 : 0 }}
                          transition={reduced ? { duration: 0 } : springs.snappy}
                        >
                          <ChevronRight className="size-3.5" />
                        </motion.span>
                      </button>
                    ) : (
                      <span className="w-7 shrink-0" aria-hidden />
                    ))}
                  <button
                    type="button"
                    data-color={rootColor ?? undefined}
                    aria-label={`${pathLabel}, ${trackersLabel(count)}`}
                    aria-pressed={on}
                    onClick={() => toggleTag(view, onChange, tag.id)}
                    className={cn(
                      'flex min-h-9 min-w-0 flex-1 items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring',
                      on
                        ? rootColor
                          ? 'bg-tint font-medium text-foreground shadow-[inset_0_0_0_1px_color-mix(in_oklab,var(--tint-accent)_40%,transparent)]'
                          : 'bg-foreground font-medium text-background'
                        : 'text-foreground/85 hover:bg-foreground/[0.06]',
                    )}
                  >
                    <TagIcon
                      name={path[0]?.icon}
                      className={cn(
                        'size-4 shrink-0',
                        on && !rootColor
                          ? 'text-background/80'
                          : rootColor
                            ? 'text-tint-accent'
                            : 'text-muted-foreground',
                      )}
                    />
                    <span className="min-w-0 flex-1 truncate">{tag.name}</span>
                    <span
                      className={cn(
                        'shrink-0 text-xs tabular-nums',
                        on
                          ? rootColor
                            ? 'text-foreground/70'
                            : 'text-background/70'
                          : 'text-muted-foreground',
                      )}
                    >
                      {count}
                    </span>
                    {on && (
                      <Check
                        className={cn(
                          'size-3.5 shrink-0',
                          rootColor ? 'text-tint-accent' : 'text-background/85',
                        )}
                        aria-hidden
                      />
                    )}
                  </button>
                </div>
              </InlineTagRow>
            );
          })}
          {rows.length === 0 && (
            <InlineTagRow key="empty" reduced={!!reduced}>
              <p className="px-2.5 py-2 text-muted-foreground text-xs">No matching tags</p>
            </InlineTagRow>
          )}
        </AnimatePresence>
      </div>
    </FilterSection>
  );
}

function InlineTagRow({ children, reduced }: { children: ReactNode; reduced: boolean }) {
  const isPresent = useIsPresent();
  return (
    <motion.div
      className="overflow-hidden"
      inert={!isPresent}
      aria-hidden={!isPresent}
      initial={{ height: 0, opacity: 0 }}
      animate={{ height: 'auto', opacity: 1 }}
      exit={{ height: 0, opacity: 0 }}
      transition={
        reduced ? { duration: 0 } : { height: springs.smooth, opacity: { duration: 0.16 } }
      }
    >
      {children}
    </motion.div>
  );
}

const badge =
  'glass-badge flex min-h-11 md:min-h-9 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring';

/**
 * Throw's chips of what filters the catalog, each taking itself off, then Clear all. Empty when
 * nothing does.
 */
export function ActiveFilters({
  view,
  tags,
  onChange,
}: Pick<CatalogFiltersProps, 'view' | 'tags' | 'onChange'>) {
  const chosen = chosenTags(view, tags);
  const any = chosen.length > 0 || view.energy.length > 0 || view.duration.length > 0;
  function take(changes: Partial<CatalogView>) {
    haptics.selection();
    onChange(changes);
  }
  return (
    <fieldset aria-label="Active filters" className="flex min-w-0 flex-wrap items-center gap-2">
      <AnimatePresence initial={false} mode="popLayout">
        {chosen.length > 1 && (
          <FilterChip key="match">
            <span className="px-0.5 text-muted-foreground text-xs">
              {view.match === 'all' ? 'All of' : 'Any of'}
            </span>
          </FilterChip>
        )}
        {chosen.map((id) => {
          const tag = tags.find((each) => each.id === id);
          return (
            tag && (
              <FilterChip key={`tag:${id}`}>
                <TagBadge
                  tag={tag}
                  tags={tags}
                  onRemove={() => take({ tagIds: view.tagIds.filter((each) => each !== id) })}
                />
              </FilterChip>
            )
          );
        })}
        {view.energy.map((energy) => (
          <FilterChip key={`energy:${energy}`}>
            <button
              type="button"
              aria-label={`Remove ${ENERGY_NAMES[energy]} energy filter`}
              onClick={() => take({ energy: view.energy.filter((each) => each !== energy) })}
              className={badge}
            >
              <Zap className="size-3.5" aria-hidden />
              {ENERGY_NAMES[energy]} energy
              <X className="size-3.5" aria-hidden />
            </button>
          </FilterChip>
        ))}
        {view.duration.map((band) => (
          <FilterChip key={`duration:${band}`}>
            <button
              type="button"
              aria-label={`Remove ${DURATION_BAND_NAMES[band]} filter`}
              onClick={() => take({ duration: view.duration.filter((each) => each !== band) })}
              className={badge}
            >
              <Clock className="size-3.5" aria-hidden />
              {DURATION_BAND_NAMES[band]}
              <X className="size-3.5" aria-hidden />
            </button>
          </FilterChip>
        ))}
        {any && (
          <FilterChip key="clear">
            <button
              type="button"
              onClick={() => take(NO_FILTERS)}
              className="flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-md px-2 font-medium md:min-h-9 text-muted-foreground text-xs outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              Clear all
            </button>
          </FilterChip>
        )}
      </AnimatePresence>
    </fieldset>
  );
}

const FilterChip = forwardRef<HTMLSpanElement, { children: ReactNode }>(function FilterChip(
  { children },
  ref,
) {
  const isPresent = useIsPresent();
  const reduced = useReducedMotion();
  return (
    <motion.span
      ref={ref}
      layout={reduced ? false : 'position'}
      inert={!isPresent}
      aria-hidden={!isPresent || undefined}
      className="inline-flex max-w-full shrink-0 whitespace-nowrap"
      initial={{ opacity: 0, scale: 0.95 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.95 }}
      transition={reduced ? { duration: 0 } : springs.smooth}
    >
      {children}
    </motion.span>
  );
});
