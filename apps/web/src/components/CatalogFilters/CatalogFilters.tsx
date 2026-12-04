import { type Energy, energySchema, type Tag } from '@bounce/shared';
import { X } from 'lucide-react';
import { ChoiceGroup, ChoiceToggles } from '@/components/ChoiceGroup/ChoiceGroup';
import { Hint } from '@/components/Hint/Hint';
import { ManagementSurface } from '@/components/ManagementSurface/ManagementSurface';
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
import { ENERGY_NAMES } from '@/lib/trackerText';
import { cn } from '@/lib/utils';

const GROUPING_CHOICES: { value: Grouping; label: string }[] = [
  { value: 'tag', label: 'Tag' },
  { value: 'scheduleType', label: 'Schedule type' },
  { value: 'priority', label: 'Priority' },
];

const ENERGY_CHOICES = energySchema.options.map((value) => ({
  value,
  label: ENERGY_NAMES[value],
}));

const DURATION_CHOICES = DURATION_BANDS.map((value) => ({
  value,
  label: DURATION_BAND_NAMES[value],
}));

/** The catalog's grouping and filters, in a sheet on a phone and a dialog on a desktop. */
export function CatalogFilters({
  open,
  onClose,
  view,
  onChange,
  tags,
}: {
  open: boolean;
  onClose: () => void;
  view: CatalogView;
  onChange: (changes: Partial<CatalogView>) => void;
  /** The home's tags in tree order. */
  tags: readonly Tag[];
}) {
  const changed =
    view.groupBy !== DEFAULT_CATALOG_VIEW.groupBy ||
    view.tagId !== null ||
    view.energy.length > 0 ||
    view.duration.length > 0;
  return (
    <ManagementSurface open={open} title="Group and filter" onClose={onClose}>
      <div className="flex flex-col gap-5">
        <ChoiceGroup
          legend="Group by"
          name="catalog-group"
          value={view.groupBy}
          options={GROUPING_CHOICES}
          onChange={(groupBy) => onChange({ groupBy })}
        />
        {tags.length > 0 && (
          <TagFilter tags={tags} value={view.tagId} onChange={(tagId) => onChange({ tagId })} />
        )}
        <ChoiceToggles<Energy>
          legend="Energy"
          values={view.energy}
          options={ENERGY_CHOICES}
          onChange={(energy) => onChange({ energy })}
        />
        <ChoiceToggles<DurationBand>
          legend="Duration"
          values={view.duration}
          options={DURATION_CHOICES}
          onChange={(duration) => onChange({ duration })}
        />
        <div className="flex gap-2">
          {changed && (
            <Button
              variant="ghost"
              className="flex-1"
              onClick={() => {
                haptics.selection();
                onChange(DEFAULT_CATALOG_VIEW);
              }}
            >
              Reset
            </Button>
          )}
          <Button className="flex-1" onClick={onClose}>
            Done
          </Button>
        </div>
      </div>
    </ManagementSurface>
  );
}

/** One tag, whose whole branch the catalog keeps, picked from the tree. */
function TagFilter({
  tags,
  value,
  onChange,
}: {
  tags: readonly Tag[];
  value: string | null;
  onChange: (tagId: string | null) => void;
}) {
  const choose = (tagId: string | null) => {
    haptics.selection();
    onChange(tagId);
  };
  return (
    <fieldset className="flex min-w-0 flex-col">
      <legend className="mb-1.5 text-muted-foreground text-xs">Tag</legend>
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
        className="max-h-[min(16rem,40dvh)] min-h-0"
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
 * Nothing when it is not filtered.
 */
export function ActiveFilters({
  view,
  tags,
  onChange,
}: {
  view: CatalogView;
  tags: readonly Tag[];
  onChange: (changes: Partial<CatalogView>) => void;
}) {
  const tag = view.tagId === null ? undefined : tags.find(({ id }) => id === view.tagId);
  if (!tag && !view.energy.length && !view.duration.length) return null;
  return (
    <ul aria-label="Filters" className="flex flex-wrap items-center gap-1.5">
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
          onClick={() => onChange({ tagId: null, energy: [], duration: [] })}
        >
          Clear filters
        </Button>
      </li>
    </ul>
  );
}

function Chip({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <li className="flex min-h-9 items-center rounded-md bg-foreground/[0.06] pl-2.5 text-xs font-medium">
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
