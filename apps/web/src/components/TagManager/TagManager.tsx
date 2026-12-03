import type { Tag } from '@bounce/shared';
import { Pencil, Plus } from 'lucide-react';
import { type FormEvent, type RefObject, useEffect, useRef, useState } from 'react';
import { DeleteConfirm } from '@/components/DeleteConfirm/DeleteConfirm';
import { ManagementSurface } from '@/components/ManagementSurface/ManagementSurface';
import { SettingsSection } from '@/components/SettingsSection/SettingsSection';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { haptics } from '@/lib/haptics';
import { useAwaitingSync } from '@/lib/syncStatus';
import { createTag, deleteTag, renameTag, useTags, useTagTrackerCounts } from '@/lib/tags';
import { trackerCountText } from '@/lib/trackerCounts';
import { holdUpdateReload } from '@/lib/useUpdateReloadBlocked';

/** What the sheet shows: a new tag, one being renamed, or one about to be deleted. */
type Open = { mode: 'new' } | { mode: 'edit' | 'delete'; id: string };

/**
 * The home's tags by name: made, renamed, and deleted after saying how many trackers that
 * affects. Tags are flat and freeform, so there is nothing else to them.
 */
export function TagManager() {
  const { tags, isLoading } = useTags();
  const awaiting = useAwaitingSync(isLoading, tags.length);
  const countOf = useTagTrackerCounts();
  const [open, setOpen] = useState<Open | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  // A tag deleted elsewhere closes its sheet.
  const target = open && open.mode !== 'new' ? tags.find(({ id }) => id === open.id) : null;
  const shown = open?.mode === 'new' || !!target;
  const close = () => setOpen(null);

  return (
    <SettingsSection
      title="Tags"
      description="A tracker can have any number of tags, for what cuts across categories."
      action={
        <Button
          variant="ghost"
          className="-my-2 rounded-full"
          disabled={awaiting}
          onClick={() => setOpen({ mode: 'new' })}
        >
          <Plus aria-hidden />
          New tag
        </Button>
      }
    >
      {awaiting ? (
        <p role="status" className="p-4 text-muted-foreground">
          Loading tags…
        </p>
      ) : tags.length === 0 ? (
        <p className="p-4 text-muted-foreground text-sm">
          No tags yet. Mark what cuts across rooms, such as Quick or Needs a ladder.
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-foreground/[0.06]">
          {tags.map((tag) => (
            <li key={tag.id} className="flex min-h-14 items-center py-1.5 pr-2 pl-2">
              <button
                type="button"
                aria-label={`Edit ${tag.name}`}
                onClick={() => setOpen({ mode: 'edit', id: tag.id })}
                className="flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-xl px-2 text-left outline-none hover:bg-foreground/[0.04] focus-visible:ring-2 focus-visible:ring-ring/70"
              >
                <span className="min-w-0 flex-1">
                  <span className="block break-words">{tag.name}</span>
                  <span className="block text-muted-foreground text-xs">
                    {trackerCountText(countOf(tag.id).active)}
                  </span>
                </span>
                <Pencil className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      <ManagementSurface
        open={shown}
        title={
          open?.mode === 'new'
            ? 'New tag'
            : open?.mode === 'delete'
              ? `Delete ${target?.name ?? 'tag'}?`
              : 'Rename tag'
        }
        onClose={close}
        initialFocusRef={open?.mode === 'delete' ? undefined : nameRef}
      >
        {open?.mode === 'new' && <TagEditor nameRef={nameRef} onDone={close} />}
        {open?.mode === 'edit' && target && (
          <TagEditor
            key={target.id}
            tag={target}
            nameRef={nameRef}
            onDone={close}
            onDelete={() => setOpen({ mode: 'delete', id: target.id })}
          />
        )}
        {open?.mode === 'delete' && target && (
          <DeleteConfirm
            kind="tag"
            name={target.name}
            count={countOf(target.id)}
            outcome="without the tag"
            onCancel={() => setOpen({ mode: 'edit', id: target.id })}
            onConfirm={() => {
              close();
              deleteTag(target.id);
            }}
          />
        )}
      </ManagementSurface>
    </SettingsSection>
  );
}

function TagEditor({
  tag,
  nameRef,
  onDone,
  onDelete,
}: {
  tag?: Tag;
  nameRef: RefObject<HTMLInputElement | null>;
  onDone: () => void;
  onDelete?: () => void;
}) {
  const [initial] = useState(tag?.name ?? '');
  const [name, setName] = useState(initial);
  const dirty = name.trim() !== initial;
  useEffect(() => (dirty ? holdUpdateReload() : undefined), [dirty]);

  function save(event: FormEvent) {
    event.preventDefault();
    if (!name.trim()) return;
    try {
      // Left as it opened, a name renamed elsewhere meanwhile stands.
      if (!tag) createTag(name);
      else if (dirty) renameTag(tag.id, name);
    } catch {
      // `write` has said why. The sheet stays, with what was typed.
      return;
    }
    haptics.success();
    onDone();
  }

  return (
    <form onSubmit={save} className="flex min-w-0 flex-col gap-4 pb-2">
      {/* biome-ignore lint/a11y/noLabelWithoutControl: the control is its child. */}
      <label className="flex flex-col gap-1 text-muted-foreground text-xs">
        Name
        <Input
          ref={nameRef}
          value={name}
          required
          maxLength={100}
          enterKeyHint="done"
          onChange={(event) => setName(event.target.value)}
        />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        {onDelete && (
          <Button
            type="button"
            variant="ghost"
            className="rounded-full text-destructive hover:text-destructive"
            onClick={onDelete}
          >
            Delete tag
          </Button>
        )}
        <div className="ml-auto flex gap-2">
          <Button type="button" variant="ghost" className="rounded-full" onClick={onDone}>
            Cancel
          </Button>
          <Button type="submit" className="rounded-full" disabled={!name.trim()}>
            {tag ? 'Save' : 'Add tag'}
          </Button>
        </div>
      </div>
    </form>
  );
}
