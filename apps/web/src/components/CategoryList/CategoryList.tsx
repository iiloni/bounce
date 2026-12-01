import type { Category } from '@bounce/shared';
import { Pencil, Trash2 } from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import { IconButton } from '@/components/IconButton/IconButton';
import { SettingsSection } from '@/components/SettingsSection/SettingsSection';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { createCategory, deleteCategory, renameCategory } from '@/lib/categories';
import { useCategories } from '@/lib/collections';
import { useAwaitingSync } from '@/lib/syncStatus';
import { holdUpdateReload } from '@/lib/useUpdateReloadBlocked';

/** A stand-in that shows categories syncing: add, rename and delete. */
export function CategoryList() {
  const { categories, isLoading } = useCategories();
  const awaiting = useAwaitingSync(isLoading, categories.length);
  const [name, setName] = useState('');
  const unsaved = name.trim() !== '';
  useEffect(() => (unsaved ? holdUpdateReload() : undefined), [unsaved]);

  function add(event: FormEvent) {
    event.preventDefault();
    if (!name.trim()) return;
    createCategory(name);
    setName('');
  }

  return (
    <SettingsSection title="Categories">
      {awaiting && (
        <p role="status" className="p-4 text-muted-foreground">
          Loading categories…
        </p>
      )}
      {categories.map((category) => (
        <CategoryRow key={category.id} category={category} />
      ))}
      <form onSubmit={add} className="flex gap-2 p-2">
        <Input
          value={name}
          maxLength={100}
          placeholder="New category"
          aria-label="New category"
          onChange={(event) => setName(event.target.value)}
        />
        <Button type="submit" variant="outline" className="h-11">
          Add
        </Button>
      </form>
    </SettingsSection>
  );
}

function CategoryRow({ category }: { category: Category }) {
  const [draft, setDraft] = useState<string | null>(null);
  const unsaved = draft !== null && draft !== category.name;
  useEffect(() => (unsaved ? holdUpdateReload() : undefined), [unsaved]);

  function rename(event: FormEvent) {
    event.preventDefault();
    if (!draft?.trim()) return;
    if (draft.trim() !== category.name) renameCategory(category.id, draft);
    setDraft(null);
  }

  if (draft !== null)
    return (
      <form onSubmit={rename} className="flex gap-2 p-2">
        <Input
          autoFocus
          value={draft}
          maxLength={100}
          aria-label={`Name of ${category.name}`}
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
      <p className="min-w-0 flex-1 break-words">{category.name}</p>
      <IconButton
        label={`Rename ${category.name}`}
        className="size-11"
        onClick={() => setDraft(category.name)}
      >
        <Pencil className="size-4" aria-hidden />
      </IconButton>
      <IconButton
        label={`Delete ${category.name}`}
        className="size-11"
        onClick={() => deleteCategory(category.id)}
      >
        <Trash2 className="size-4" aria-hidden />
      </IconButton>
    </div>
  );
}
