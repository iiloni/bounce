import { type Tag, tagSubtreeIds } from '@bounce/shared';
import { ArrowDown, ArrowUp, Ellipsis, Pencil, Plus, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { IconButton } from '@/components/IconButton/IconButton';
import { ManagementSurface } from '@/components/ManagementSurface/ManagementSurface';
import { SettingsSection } from '@/components/SettingsSection/SettingsSection';
import { TagEditor } from '@/components/TagForm/TagForm';
import { TagIcon } from '@/components/TagIcon/TagIcon';
import { TagTree } from '@/components/TagTree/TagTree';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { haptics } from '@/lib/haptics';
import { useAwaitingSync } from '@/lib/syncStatus';
import { deleteTag, moveTag, useTagDeleteImpact, useTags } from '@/lib/tags';
import { siblingsOf } from '@/lib/tagTree';

/**
 * Throw's tag management, for the home: make, rename, recolor, give an icon, move, order and
 * delete tags, each change a write that waits offline. Its forms are sheets on a phone and
 * centred dialogs on a desktop.
 */
export function TagManager() {
  const { tags, isLoading } = useTags();
  const awaiting = useAwaitingSync(isLoading, tags.length);
  const [editing, setEditing] = useState<{ tag?: Tag; parentId: string | null } | null>(null);
  const [deleting, setDeleting] = useState<Tag | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  function move(tag: Tag, offset: number) {
    try {
      moveTag(tag.id, offset);
    } catch {
      // `write` has said why.
      return;
    }
    haptics.selection();
  }

  return (
    <SettingsSection
      title="Tags"
      description="Group trackers by area or kind. A top-level tag’s color and icon show on its whole branch."
      action={
        <Button
          disabled={awaiting}
          variant="ghost"
          className="-my-2 h-11 rounded-full"
          onClick={() => {
            haptics.toggle();
            setEditing({ parentId: null });
          }}
        >
          <Plus />
          New tag
        </Button>
      }
    >
      <div className="flex min-w-0 flex-col p-2">
        {awaiting ? (
          <p role="status" className="p-2 text-muted-foreground text-sm">
            Loading tags…
          </p>
        ) : !tags.length ? (
          <p className="p-2 text-muted-foreground text-sm">
            No tags yet. Make one, then add tags under it to group related trackers.
          </p>
        ) : (
          <TagTree
            tags={tags}
            renderTag={(tag, path) => {
              const root = path[0] ?? tag;
              const label = path.map((item) => item.name).join(' / ');
              const siblings = siblingsOf(tags, tag.id);
              const index = siblings.findIndex(({ id }) => id === tag.id);
              return (
                <>
                  <button
                    type="button"
                    aria-label={`Edit ${label}`}
                    onClick={() => setEditing({ tag, parentId: tag.parentId })}
                    className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-xl px-2 text-left outline-none hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span
                      data-color={root.color ?? undefined}
                      className={root.color ? 'text-tint-accent' : 'text-muted-foreground'}
                    >
                      <TagIcon name={root.icon} className="size-4" />
                    </span>
                    <span className="min-w-0 truncate text-sm">{tag.name}</span>
                    <Pencil className="ml-auto size-3.5 shrink-0 text-muted-foreground" />
                  </button>
                  <IconButton
                    label={`Add a tag under ${tag.name}`}
                    className="size-11 shrink-0 text-muted-foreground"
                    onClick={() => setEditing({ parentId: tag.id })}
                  >
                    <Plus />
                  </IconButton>
                  <DropdownMenu modal={false}>
                    <DropdownMenuTrigger asChild>
                      <IconButton
                        label={`More for ${tag.name}`}
                        className="size-11 shrink-0 text-muted-foreground"
                      >
                        <Ellipsis />
                      </IconButton>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem disabled={index <= 0} onSelect={() => move(tag, -1)}>
                        <ArrowUp />
                        Move up
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        disabled={index < 0 || index >= siblings.length - 1}
                        onSelect={() => move(tag, 1)}
                      >
                        <ArrowDown />
                        Move down
                      </DropdownMenuItem>
                      <DropdownMenuItem variant="destructive" onSelect={() => setDeleting(tag)}>
                        <Trash2 />
                        Delete
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </>
              );
            }}
          />
        )}
      </div>
      <ManagementSurface
        open={editing !== null}
        title={editing?.tag ? 'Edit tag' : 'New tag'}
        onClose={() => setEditing(null)}
        initialFocusRef={nameRef}
      >
        {editing && (
          <TagEditor
            key={editing.tag?.id ?? `new:${editing.parentId}`}
            tags={tags}
            initial={editing}
            onDone={() => setEditing(null)}
            nameRef={nameRef}
          />
        )}
      </ManagementSurface>
      <ManagementSurface
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        title={`Delete ${deleting?.name ?? 'tag'}?`}
      >
        {deleting && (
          <TagDeleteConfirm tag={deleting} tags={tags} onDone={() => setDeleting(null)} />
        )}
      </ManagementSurface>
    </SettingsSection>
  );
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** The words a tag's deletion is confirmed with: what goes, and how many trackers it touches. */
export function deleteTagText(tagsInBranch: number, trackers: number) {
  const branch = tagsInBranch > 1;
  const what = branch
    ? `This tag and the ${plural(tagsInBranch - 1, 'tag', 'tags')} under it will be deleted.`
    : 'This tag will be deleted.';
  const affected = !trackers
    ? branch
      ? 'No tracker has any of them.'
      : 'No tracker has it.'
    : `${plural(trackers, 'tracker has', 'trackers have')} ${branch ? 'one of them' : 'it'}, and ${trackers === 1 ? 'keeps' : 'keep'} everything else.`;
  return `${what} ${affected} This cannot be undone.`;
}

/** The delete confirmation's content, kept apart from its sheet like `TagEditor`. */
export function TagDeleteConfirm({
  tag,
  tags,
  onDone,
}: {
  tag: Tag;
  tags: readonly Tag[];
  onDone: () => void;
}) {
  const trackers = useTagDeleteImpact(tag.id);
  const branch = tagSubtreeIds(tags, tag.id).size;
  return (
    <>
      <p className="mb-5 text-muted-foreground text-sm">{deleteTagText(branch, trackers)}</p>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" className="h-11 rounded-full" onClick={onDone}>
          Cancel
        </Button>
        <Button
          variant="destructive"
          className="h-11 rounded-full"
          onClick={() => {
            try {
              deleteTag(tag.id);
            } catch {
              // `write` has said why.
              return;
            }
            haptics.warning();
            onDone();
          }}
        >
          Delete tag
        </Button>
      </div>
    </>
  );
}
