import type { Tag } from '@bounce/shared';
import { Pencil, Trash2 } from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import { IconButton } from '@/components/IconButton/IconButton';
import { SettingsSection } from '@/components/SettingsSection/SettingsSection';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAwaitingSync } from '@/lib/syncStatus';
import { createTag, deleteTag, updateTag, useTags } from '@/lib/tags';
import { holdUpdateReload } from '@/lib/useUpdateReloadBlocked';

/** A stand-in that shows tags syncing: add, rename and delete. */
export function TagList() {
  const { tags, isLoading } = useTags();
  const parents = new Set(tags.map((tag) => tag.parentId));
  const awaiting = useAwaitingSync(isLoading, tags.length);
  const [name, setName] = useState('');
  const unsaved = name.trim() !== '';
  useEffect(() => (unsaved ? holdUpdateReload() : undefined), [unsaved]);

  function add(event: FormEvent) {
    event.preventDefault();
    if (!name.trim()) return;
    createTag(name);
    setName('');
  }

  return (
    <SettingsSection title="Tags">
      {awaiting && (
        <p role="status" className="p-4 text-muted-foreground">
          Loading tags…
        </p>
      )}
      {tags.map((tag) => (
        <TagRow key={tag.id} tag={tag} hasChildren={parents.has(tag.id)} />
      ))}
      <form onSubmit={add} className="flex gap-2 p-2">
        <Input
          value={name}
          maxLength={100}
          placeholder="New tag"
          aria-label="New tag"
          onChange={(event) => setName(event.target.value)}
        />
        <Button type="submit" variant="outline" className="h-11">
          Add
        </Button>
      </form>
    </SettingsSection>
  );
}

function TagRow({ tag, hasChildren }: { tag: Tag; hasChildren: boolean }) {
  const [draft, setDraft] = useState<string | null>(null);
  const unsaved = draft !== null && draft !== tag.name;
  useEffect(() => (unsaved ? holdUpdateReload() : undefined), [unsaved]);

  function rename(event: FormEvent) {
    event.preventDefault();
    if (!draft?.trim()) return;
    if (draft.trim() !== tag.name) updateTag(tag.id, { name: draft });
    setDraft(null);
  }

  if (draft !== null)
    return (
      <form onSubmit={rename} className="flex gap-2 p-2">
        <Input
          autoFocus
          value={draft}
          maxLength={100}
          aria-label={`Name of ${tag.name}`}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => event.key === 'Escape' && setDraft(null)}
        />
        <Button type="button" variant="ghost" className="h-11" onClick={() => setDraft(null)}>
          Cancel
        </Button>
        <Button type="submit" className="h-11">
          Save
        </Button>
      </form>
    );
  return (
    <div className="flex min-h-14 items-center gap-1 py-1 pr-2 pl-4">
      <p className="min-w-0 flex-1 break-words">{tag.name}</p>
      <IconButton
        label={`Rename ${tag.name}`}
        className="size-11"
        onClick={() => setDraft(tag.name)}
      >
        <Pencil className="size-4" aria-hidden />
      </IconButton>
      <IconButton
        label={`Delete ${tag.name}`}
        className="size-11"
        onClick={() => {
          if (
            hasChildren &&
            !window.confirm(
              `Delete “${tag.name}” and all tags under it? Their assignments will be cleared from trackers.`,
            )
          )
            return;
          deleteTag(tag.id);
        }}
      >
        <Trash2 className="size-4" aria-hidden />
      </IconButton>
    </div>
  );
}
