import { Button } from '@/components/ui/button';
import { haptics } from '@/lib/haptics';
import { type TrackerCount, trackerCountText } from '@/lib/trackerCounts';

/**
 * Asks before a category or tag goes, saying how many trackers have it and that they stay.
 * Deleted trackers are counted apart, since they are not in view.
 */
export function DeleteConfirm({
  kind,
  name,
  count,
  outcome,
  onCancel,
  onConfirm,
}: {
  kind: 'category' | 'tag';
  name: string;
  count: TrackerCount;
  /** Where its trackers stay, such as "under No category". */
  outcome: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const has = kind === 'category' ? 'in' : 'tagged';
  return (
    <div className="flex flex-col gap-5 pb-2">
      <div className="flex flex-col gap-2 text-sm">
        <p>
          {count.active === 0 ? (
            <>
              No trackers are {has} {name}.
            </>
          ) : (
            <>
              <strong className="font-semibold">{trackerCountText(count.active)}</strong>{' '}
              {count.active === 1 ? 'is' : 'are'} {has} {name}.{' '}
              {count.active === 1 ? 'It stays' : 'They stay'}, {outcome}.
            </>
          )}
        </p>
        {count.deleted > 0 && (
          <p className="text-muted-foreground">
            So {count.deleted === 1 ? 'is' : 'are'} {count.deleted} deleted{' '}
            {count.deleted === 1 ? 'tracker' : 'trackers'}, which{' '}
            {count.deleted === 1 ? 'loses' : 'lose'} it too.
          </p>
        )}
        <p className="text-muted-foreground">This cannot be undone.</p>
      </div>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" className="rounded-full" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          variant="destructive"
          className="rounded-full"
          onClick={() => {
            haptics.warning();
            onConfirm();
          }}
        >
          Delete {kind}
        </Button>
      </div>
    </div>
  );
}
