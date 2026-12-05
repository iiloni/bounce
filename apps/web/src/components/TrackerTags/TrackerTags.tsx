import { memo } from 'react';
import { Hint } from '@/components/Hint/Hint';
import { type BadgeTag, TagBadge } from '@/components/TagBadge/TagBadge';
import { cn } from '@/lib/utils';

/** How many badges a card shows before counting the rest, so a card stays one quiet row. */
export const CARD_BADGES = 3;

/**
 * Throw's TaskTags: a tracker's tags, its primary first, wrapping. A tag that is both primary
 * and secondary shows once. It reads no collection, so any screen can draw one; memoised, as
 * every card of a list may.
 */
export const TrackerTags = memo(function TrackerTags({
  tags,
  primaryTagId,
  secondaryTagIds,
  interactive,
  card = false,
  className,
}: {
  tags: readonly BadgeTag[];
  primaryTagId: string | null;
  secondaryTagIds: readonly string[];
  /** Whether a tap shows a badge's path. By default everywhere but on a card. */
  interactive?: boolean;
  /**
   * On a card: not a landmark of its own, without blur on the opaque card, and at most
   * `CARD_BADGES` badges with a count of the rest.
   */
  card?: boolean;
  className?: string;
}) {
  const byId = new Map(tags.map((tag) => [tag.id, tag]));
  const primary = primaryTagId ? byId.get(primaryTagId) : undefined;
  const secondary = [...new Set(secondaryTagIds)].flatMap((id) => {
    const tag = byId.get(id);
    return tag && id !== primaryTagId ? [tag] : [];
  });
  if (!primary && !secondary.length) return null;
  const all = [...(primary ? [primary] : []), ...secondary];
  const shown = card ? all.slice(0, CARD_BADGES) : all;
  const hidden = all.length - shown.length;
  const badges = (
    <>
      {shown.map((tag) => (
        <TagBadge
          key={tag.id}
          tag={tag}
          tags={tags}
          primary={tag === primary}
          interactive={interactive ?? !card}
          flat={card}
        />
      ))}
      {hidden > 0 && (
        // The count says how many, the hint which: on screen and to a screen reader.
        <Hint
          label={all
            .slice(shown.length)
            .map((tag) => tag.name)
            .join(', ')}
          describe
        >
          <span className="text-foreground/55 text-xs tabular-nums">+{hidden}</span>
        </Hint>
      )}
    </>
  );
  const layout = cn('flex min-w-0 flex-wrap items-center gap-1.5', className);
  return card ? (
    <div className={layout}>{badges}</div>
  ) : (
    <section aria-label="Tracker tags" className={layout}>
      {badges}
    </section>
  );
});
