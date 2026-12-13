import type { Tag } from '@bounce/shared';
import { useId } from 'react';
import { Hint } from '@/components/Hint/Hint';
import { NewTagButton } from '@/components/NewTag/NewTag';
import { TagIcon } from '@/components/TagIcon/TagIcon';
import { TagTree } from '@/components/TagTree/TagTree';
import { haptics } from '@/lib/haptics';

/**
 * Throw's searchable tree of secondary tags. The primary tag is picked by its color beside
 * it; a tag may hold both roles (`docs/data-model.md`), so the primary is only marked here.
 */
export function TagPicker({
  tags,
  primaryTagId,
  secondaryTagIds,
  mixedTagIds,
  onChange,
  onNewTag,
}: {
  tags: readonly Tag[];
  primaryTagId: string | null;
  secondaryTagIds: readonly string[];
  /** Tags some of several trackers have and others do not, shown as neither checked nor not. */
  mixedTagIds?: readonly string[];
  onChange: (id: string, present: boolean) => void;
  /** Offers a new top-level tag beside the search, to add at once. */
  onNewTag?: () => void;
}) {
  const marker = useId();
  const newTag = onNewTag && <NewTagButton onClick={onNewTag} className="ml-1" />;
  return (
    <section aria-label="Secondary tags" className="flex min-h-0 min-w-0 flex-1 flex-col">
      {!tags.length ? (
        <div className="flex items-center gap-2">
          <p className="min-w-0 flex-1 px-1 py-3 text-muted-foreground text-sm">
            No tags yet. Make one to group trackers.
          </p>
          {newTag}
        </div>
      ) : (
        <TagTree
          tags={tags}
          searchPosition="bottom"
          searchAccessory={() => newTag}
          className="max-h-[min(20rem,45dvh)] min-h-0 flex-1"
          renderTag={(tag, path) => {
            const label = path.map((item) => item.name).join(' / ');
            const root = path[0] ?? tag;
            return (
              <label className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-xl px-2 hover:bg-foreground/5 has-focus-visible:ring-2 has-focus-visible:ring-ring">
                <span
                  data-color={root.color ?? undefined}
                  className={root.color ? 'text-tint-accent' : 'text-muted-foreground'}
                >
                  <TagIcon name={root.icon} className="size-4" />
                </span>
                {/* The tree shows the path; the checkbox is named by it. */}
                <Hint label={label} whenTruncated>
                  <span className="min-w-0 flex-1 truncate text-sm">{tag.name}</span>
                </Hint>
                {tag.id === primaryTagId && (
                  <span id={marker} className="text-muted-foreground text-xs">
                    Primary
                  </span>
                )}
                <input
                  type="checkbox"
                  aria-label={label}
                  aria-describedby={tag.id === primaryTagId ? marker : undefined}
                  checked={secondaryTagIds.includes(tag.id)}
                  ref={(input) => {
                    if (input) input.indeterminate = mixedTagIds?.includes(tag.id) ?? false;
                  }}
                  onChange={(event) => {
                    haptics.toggle();
                    onChange(tag.id, event.target.checked);
                  }}
                  className="size-4 shrink-0 accent-brand"
                />
              </label>
            );
          }}
        />
      )}
    </section>
  );
}
