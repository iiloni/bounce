import type { Category, Color } from '@bounce/shared';
import { ChevronDown, ChevronUp, Pencil, Plus } from 'lucide-react';
import {
  type FormEvent,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { CategoryAppearance } from '@/components/CategoryAppearance/CategoryAppearance';
import { CategoryIcon } from '@/components/CategoryIcon/CategoryIcon';
import { CategoryMark } from '@/components/CategoryPicker/CategoryPicker';
import { DeleteConfirm } from '@/components/DeleteConfirm/DeleteConfirm';
import { IconButton } from '@/components/IconButton/IconButton';
import { ManagementSurface } from '@/components/ManagementSurface/ManagementSurface';
import { SettingsSection } from '@/components/SettingsSection/SettingsSection';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  createCategory,
  deleteCategory,
  moveCategory,
  updateCategory,
  useCategoryTrackerCounts,
} from '@/lib/categories';
import { useCategories } from '@/lib/collections';
import { haptics } from '@/lib/haptics';
import { useAwaitingSync } from '@/lib/syncStatus';
import { trackerCountText } from '@/lib/trackerCounts';
import { holdUpdateReload } from '@/lib/useUpdateReloadBlocked';
import { cn } from '@/lib/utils';

/** What the sheet shows: a new category, one being edited, or one about to be deleted. */
type Open = { mode: 'new' } | { mode: 'edit' | 'delete'; id: string };

/**
 * The home's categories in their order, which is the order they are grouped in: made, edited,
 * moved up and down, and deleted after saying how many trackers that affects.
 */
export function CategoryManager() {
  const { categories, isLoading } = useCategories();
  const awaiting = useAwaitingSync(isLoading, categories.length);
  const countOf = useCategoryTrackerCounts();
  const [open, setOpen] = useState<Open | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  // The move button that was pressed, so focus stays on it as its row changes place.
  const moved = useRef<{ id: string; direction: 'up' | 'down' } | null>(null);

  // A category deleted elsewhere closes its sheet.
  const target = open && open.mode !== 'new' ? categories.find(({ id }) => id === open.id) : null;
  const shown = open?.mode === 'new' || !!target;
  const close = () => setOpen(null);

  useLayoutEffect(() => {
    const last = moved.current;
    if (!last) return;
    moved.current = null;
    const button = (direction: string) =>
      list.current?.querySelector<HTMLElement>(
        `[data-move="${direction}"][data-category="${last.id}"]:not([aria-hidden])`,
      );
    (button(last.direction) ?? button(last.direction === 'up' ? 'down' : 'up'))?.focus();
  });

  function move(category: Category, direction: 'up' | 'down') {
    const index = categories.findIndex(({ id }) => id === category.id);
    moved.current = { id: category.id, direction };
    haptics.selection();
    moveCategory(category.id, direction === 'up' ? index - 1 : index + 1);
  }

  return (
    <SettingsSection
      title="Categories"
      description="A tracker has one category at most. Their order here is the order they are grouped in."
      action={
        <Button
          variant="ghost"
          className="-my-2 rounded-full"
          disabled={awaiting}
          onClick={() => setOpen({ mode: 'new' })}
        >
          <Plus aria-hidden />
          New category
        </Button>
      }
    >
      {awaiting ? (
        <p role="status" className="p-4 text-muted-foreground">
          Loading categories…
        </p>
      ) : categories.length === 0 ? (
        <p className="p-4 text-muted-foreground text-sm">
          No categories yet. Group trackers by room or by kind, such as Kitchen or Car.
        </p>
      ) : (
        <ul ref={list} className="flex flex-col divide-y divide-foreground/[0.06]">
          {categories.map((category, index) => {
            const count = countOf(category.id).active;
            return (
              <li key={category.id} className="flex min-h-14 items-center gap-1 py-1.5 pr-2 pl-2">
                <button
                  type="button"
                  aria-label={`Edit ${category.name}`}
                  onClick={() => setOpen({ mode: 'edit', id: category.id })}
                  className="flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-xl px-2 text-left outline-none hover:bg-foreground/[0.04] focus-visible:ring-2 focus-visible:ring-ring/70"
                >
                  <span className="flex size-5 shrink-0 items-center justify-center">
                    {category.icon === null && category.color === null ? (
                      // Plain, so a category without a mark still lines up with the others.
                      <CategoryIcon name={null} className="size-4 text-muted-foreground/60" />
                    ) : (
                      <CategoryMark icon={category.icon} color={category.color} />
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block break-words">{category.name}</span>
                    <span className="block text-muted-foreground text-xs">
                      {trackerCountText(count)}
                    </span>
                  </span>
                  <Pencil className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                </button>
                {(['up', 'down'] as const).map((direction) => {
                  // The end rows keep the button's room, so the others do not shift.
                  const useless =
                    direction === 'up' ? index === 0 : index === categories.length - 1;
                  return (
                    <IconButton
                      key={direction}
                      label={`Move ${category.name} ${direction}`}
                      data-move={direction}
                      data-category={category.id}
                      aria-hidden={useless || undefined}
                      tabIndex={useless ? -1 : undefined}
                      className={cn('size-11 text-muted-foreground', useless && 'invisible')}
                      onClick={() => move(category, direction)}
                    >
                      {direction === 'up' ? <ChevronUp aria-hidden /> : <ChevronDown aria-hidden />}
                    </IconButton>
                  );
                })}
              </li>
            );
          })}
        </ul>
      )}
      <ManagementSurface
        open={shown}
        title={
          open?.mode === 'new'
            ? 'New category'
            : open?.mode === 'delete'
              ? `Delete ${target?.name ?? 'category'}?`
              : 'Edit category'
        }
        onClose={close}
        initialFocusRef={open?.mode === 'delete' ? undefined : nameRef}
      >
        {open?.mode === 'new' && <CategoryEditor nameRef={nameRef} onDone={close} />}
        {open?.mode === 'edit' && target && (
          <CategoryEditor
            key={target.id}
            category={target}
            nameRef={nameRef}
            onDone={close}
            onDelete={() => setOpen({ mode: 'delete', id: target.id })}
          />
        )}
        {open?.mode === 'delete' && target && (
          <DeleteConfirm
            kind="category"
            name={target.name}
            count={countOf(target.id)}
            outcome="under No category"
            onCancel={() => setOpen({ mode: 'edit', id: target.id })}
            onConfirm={() => {
              close();
              deleteCategory(target.id);
            }}
          />
        )}
      </ManagementSurface>
    </SettingsSection>
  );
}

function CategoryEditor({
  category,
  nameRef,
  onDone,
  onDelete,
}: {
  category?: Category;
  nameRef: RefObject<HTMLInputElement | null>;
  onDone: () => void;
  onDelete?: () => void;
}) {
  // What the sheet opened with. Only the fields changed from it are sent, so an edit that
  // arrives from another device meanwhile is not undone by a field left alone here.
  const [initial] = useState(() => ({
    name: category?.name ?? '',
    color: category?.color ?? null,
    icon: category?.icon ?? null,
  }));
  const [name, setName] = useState(initial.name);
  const [color, setColor] = useState<Color | null>(initial.color);
  const [icon, setIcon] = useState<string | null>(initial.icon);
  const changes = {
    ...(name.trim() !== initial.name && { name }),
    ...(color !== initial.color && { color }),
    ...(icon !== initial.icon && { icon }),
  };
  const dirty = Object.keys(changes).length > 0;
  useEffect(() => (dirty ? holdUpdateReload() : undefined), [dirty]);

  function save(event: FormEvent) {
    event.preventDefault();
    if (!name.trim()) return;
    try {
      if (category) updateCategory(category.id, changes);
      else createCategory(name, { color, icon });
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
      <CategoryAppearance
        color={color}
        icon={icon}
        onColorChange={setColor}
        onIconChange={setIcon}
      />
      <div className="flex flex-wrap items-center gap-2">
        {onDelete && (
          <Button
            type="button"
            variant="ghost"
            className="rounded-full text-destructive hover:text-destructive"
            onClick={onDelete}
          >
            Delete category
          </Button>
        )}
        <div className="ml-auto flex gap-2">
          <Button type="button" variant="ghost" className="rounded-full" onClick={onDone}>
            Cancel
          </Button>
          <Button type="submit" className="rounded-full" disabled={!name.trim()}>
            {category ? 'Save' : 'Add category'}
          </Button>
        </div>
      </div>
    </form>
  );
}
