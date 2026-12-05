import { type Energy, energySchema, type Tag } from '@bounce/shared';
import { Clock, Layers, type LucideIcon, Tags, X, Zap } from 'lucide-react';
import { AnimatePresence, animate, motion, useIsPresent, useReducedMotion } from 'motion/react';
import { type ReactNode, useId, useLayoutEffect, useRef, useState } from 'react';
import { z } from 'zod';
import { ChoiceGroup, ChoiceToggles } from '@/components/ChoiceGroup/ChoiceGroup';
import { Hint } from '@/components/Hint/Hint';
import { SegmentedTabs } from '@/components/SegmentedTabs/SegmentedTabs';
import { TagBadge } from '@/components/TagBadge/TagBadge';
import { TagIcon } from '@/components/TagIcon/TagIcon';
import { TagTree } from '@/components/TagTree/TagTree';
import { Button } from '@/components/ui/button';
import {
  type CatalogView,
  DEFAULT_CATALOG_VIEW,
  DURATION_BAND_NAMES,
  DURATION_BANDS,
  type DurationBand,
  type Grouping,
} from '@/lib/catalog';
import { haptics } from '@/lib/haptics';
import { springs } from '@/lib/motion';
import { usePersistentState } from '@/lib/storage';
import { ENERGY_NAMES } from '@/lib/trackerText';
import { cn } from '@/lib/utils';

const GROUPING_CHOICES: { value: Grouping; label: string; name: string }[] = [
  { value: 'tag', label: 'Tag', name: 'Tag' },
  { value: 'scheduleType', label: 'Schedule', name: 'Schedule type' },
  { value: 'priority', label: 'Priority', name: 'Priority' },
];

const ENERGY_CHOICES = energySchema.options.map((value) => ({
  value,
  label: ENERGY_NAMES[value],
}));

const DURATION_CHOICES = DURATION_BANDS.map((value) => ({
  value,
  label: DURATION_BAND_NAMES[value],
}));

export interface CatalogFiltersProps {
  view: CatalogView;
  onChange: (changes: Partial<CatalogView>) => void;
  /** The home's tags in tree order. */
  tags: readonly Tag[];
}

/** Whether the tag the view keeps still exists, and so filters anything. */
const tagChosen = (view: CatalogView, tags: readonly Tag[]) =>
  view.tagId !== null && tags.some(({ id }) => id === view.tagId);

/** How many filters are on, for the filter button's count. The grouping is not a filter. */
export function filterCount(view: CatalogView, tags: readonly Tag[]) {
  return Number(tagChosen(view, tags)) + view.energy.length + view.duration.length;
}

function GroupControls({
  view,
  onChange,
  hideLegend,
}: CatalogFiltersProps & { hideLegend?: boolean }) {
  return (
    <ChoiceGroup
      legend="Group by"
      hideLegend={hideLegend}
      name="catalog-group"
      value={view.groupBy}
      options={GROUPING_CHOICES}
      onChange={(groupBy) => onChange({ groupBy })}
    />
  );
}

function EnergyControls({
  view,
  onChange,
  hideLegend,
}: CatalogFiltersProps & { hideLegend?: boolean }) {
  return (
    <ChoiceToggles<Energy>
      legend="Energy"
      hideLegend={hideLegend}
      values={view.energy}
      options={ENERGY_CHOICES}
      onChange={(energy) => onChange({ energy })}
    />
  );
}

function DurationControls({
  view,
  onChange,
  hideLegend,
}: CatalogFiltersProps & { hideLegend?: boolean }) {
  return (
    <ChoiceToggles<DurationBand>
      legend="Duration"
      hideLegend={hideLegend}
      values={view.duration}
      options={DURATION_CHOICES}
      onChange={(duration) => onChange({ duration })}
    />
  );
}

const filterTabSchema = z.enum(['group', 'tag', 'energy', 'duration']);
type FilterTab = z.infer<typeof filterTabSchema>;
const TAB_ORDER: FilterTab[] = ['group', 'tag', 'energy', 'duration'];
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
 * The grouping and filters one section at a time, over Catch's tabs at the foot of the card
 * that rises above the search field: Group, Tag, Energy and Duration. Each choice applies at
 * once.
 */
export function TabbedFilters({ view, onChange, tags }: CatalogFiltersProps) {
  const ids = useId();
  const [chosenTab, setTab] = usePersistentState(FILTER_TAB_KEY, filterTabSchema, 'group');
  // A home without tags has no Tag section.
  const tab = chosenTab === 'tag' && tags.length === 0 ? 'group' : chosenTab;
  const [direction, setDirection] = useState(1);
  function selectTab(next: FilterTab | null) {
    if (!next || next === tab) return;
    haptics.selection();
    setDirection(TAB_ORDER.indexOf(next) > TAB_ORDER.indexOf(tab) ? 1 : -1);
    setTab(next);
  }
  const tabId = (value: FilterTab) => `${ids}-${value}-tab`;
  const viewId = (value: FilterTab) => `${ids}-${value}`;
  const props = { view, onChange, tags, hideLegend: true };
  return (
    <div className="flex min-h-0 flex-col gap-2">
      <FilterTabContents tab={tab}>
        <AnimatePresence initial={false} custom={direction}>
          <FilterTabView
            key={tab}
            id={viewId(tab)}
            labelledBy={tabId(tab)}
            direction={direction}
            scroll={tab !== 'tag'}
          >
            <div className="p-1">
              {tab === 'group' && <GroupControls {...props} />}
              {tab === 'tag' && (
                <TagFilter
                  tags={tags}
                  value={view.tagId}
                  onChange={(tagId) => onChange({ tagId })}
                  hideLegend
                  treeClassName="max-h-[clamp(6rem,calc(var(--catalog-filter-view-max,24rem)-7rem),18rem)]"
                />
              )}
              {tab === 'energy' && <EnergyControls {...props} />}
              {tab === 'duration' && <DurationControls {...props} />}
            </div>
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
            value: 'tag',
            id: tabId('tag'),
            controls: viewId('tag'),
            label: 'Tag',
            icon: <TabIcon icon={Tags} active={tagChosen(view, tags)} />,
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
  /** Whether the section scrolls as a whole; the tag section scrolls only its tree. */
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

/**
 * Every section at once, for the column beside the gallery on a wide screen, where there is
 * room for them all and no card to open.
 */
export function SidebarFilters({ view, onChange, tags }: CatalogFiltersProps) {
  const props = { view, onChange, tags };
  return (
    <div className="flex flex-col gap-5">
      <GroupControls {...props} />
      {tags.length > 0 && (
        <TagFilter
          tags={tags}
          value={view.tagId}
          onChange={(tagId) => onChange({ tagId })}
          treeClassName="max-h-[min(20rem,40dvh)]"
        />
      )}
      <EnergyControls {...props} />
      <DurationControls {...props} />
    </div>
  );
}

/** One tag, whose whole branch the catalog keeps, picked from the tree. */
function TagFilter({
  tags,
  value,
  onChange,
  hideLegend = false,
  treeClassName,
}: {
  tags: readonly Tag[];
  value: string | null;
  onChange: (tagId: string | null) => void;
  hideLegend?: boolean;
  treeClassName?: string;
}) {
  const choose = (tagId: string | null) => {
    haptics.selection();
    onChange(tagId);
  };
  return (
    <fieldset className="flex min-w-0 flex-col">
      <legend className={cn('mb-1.5 text-muted-foreground text-xs', hideLegend && 'sr-only')}>
        Tag
      </legend>
      {/* Its radio lines up with the tree's, whose scrollbar keeps a gutter. */}
      <label className={cn(row, 'mr-3')}>
        <span className="min-w-0 flex-1 text-sm">Any tag</span>
        <input
          type="radio"
          name="catalog-tag"
          checked={value === null}
          onChange={() => choose(null)}
          className="size-4 shrink-0 accent-brand"
        />
      </label>
      <TagTree
        tags={tags}
        searchPosition="bottom"
        className={cn('min-h-0', treeClassName)}
        renderTag={(tag, path) => {
          const label = path.map((item) => item.name).join(' / ');
          const root = path[0] ?? tag;
          return (
            <label className={cn(row, 'flex-1')}>
              <span
                data-color={root.color ?? undefined}
                className={root.color ? 'text-tint-accent' : 'text-muted-foreground'}
              >
                <TagIcon name={root.icon} className="size-4" />
              </span>
              <Hint label={label} whenTruncated>
                <span className="min-w-0 flex-1 truncate text-sm">{tag.name}</span>
              </Hint>
              <input
                type="radio"
                name="catalog-tag"
                aria-label={label}
                checked={value === tag.id}
                onChange={() => choose(tag.id)}
                className="size-4 shrink-0 accent-brand"
              />
            </label>
          );
        }}
      />
    </fieldset>
  );
}

const row =
  'flex min-h-11 min-w-0 cursor-pointer items-center gap-2 rounded-xl px-2 hover:bg-foreground/5 has-focus-visible:ring-2 has-focus-visible:ring-ring';

/**
 * What the catalog is filtered by, each with a way to take it off, and Clear for all of them.
 * Nothing when it is not filtered. `nowrap` keeps them to one line that scrolls sideways, for
 * the floating bar.
 */
export function ActiveFilters({
  view,
  tags,
  onChange,
  nowrap = false,
}: CatalogFiltersProps & { nowrap?: boolean }) {
  const tag = view.tagId === null ? undefined : tags.find(({ id }) => id === view.tagId);
  if (!tag && !view.energy.length && !view.duration.length) return null;
  return (
    <ul
      aria-label="Filters"
      className={cn(
        'flex items-center gap-1.5',
        nowrap ? 'flex-nowrap overflow-x-auto [scrollbar-width:none] [&>li]:shrink-0' : 'flex-wrap',
      )}
    >
      {tag && (
        <li className="flex">
          <TagBadge tag={tag} tags={tags} onRemove={() => onChange({ tagId: null })} />
        </li>
      )}
      {view.energy.map((energy) => (
        <Chip
          key={energy}
          label={`${ENERGY_NAMES[energy]} energy`}
          onRemove={() => onChange({ energy: view.energy.filter((each) => each !== energy) })}
        />
      ))}
      {view.duration.map((band) => (
        <Chip
          key={band}
          label={DURATION_BAND_NAMES[band]}
          onRemove={() => onChange({ duration: view.duration.filter((each) => each !== band) })}
        />
      ))}
      <li>
        <Button
          variant="ghost"
          className="text-muted-foreground"
          onClick={() => {
            haptics.selection();
            onChange({ tagId: null, energy: [], duration: [] });
          }}
        >
          Clear filters
        </Button>
      </li>
    </ul>
  );
}

function Chip({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <li className="glass-badge flex min-h-9 items-center rounded-md pl-2.5 text-xs font-medium whitespace-nowrap">
      {label}
      <button
        type="button"
        aria-label={`Remove ${label}`}
        onClick={onRemove}
        className="flex size-9 shrink-0 items-center justify-center rounded-md outline-none hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <X className="size-3.5" aria-hidden />
      </button>
    </li>
  );
}
