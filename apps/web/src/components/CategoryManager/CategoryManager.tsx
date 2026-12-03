import type { Category, Color } from '@bounce/shared';
import { GripVertical, Pencil, Plus } from 'lucide-react';
import { type DragControls, Reorder, useDragControls } from 'motion/react';
import {
  type FormEvent,
  type KeyboardEvent,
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
import { Hint } from '@/components/Hint/Hint';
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
 * dragged into place, and deleted after saying how many trackers that affects.
 */
export function CategoryManager() {
  const { categories, isLoading } = useCategories();
  const awaiting = useAwaitingSync(isLoading, categories.length);
  const countOf = useCategoryTrackerCounts();
  const [open, setOpen] = useState<Open | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  // A category deleted elsewhere closes its sheet.
  const target = open && open.mode !== 'new' ? categories.find(({ id }) => id === open.id) : null;
  const shown = open?.mode === 'new' || !!target;
  const close = () => setOpen(null);

  return (
    <SettingsSection
      title="Categories"
      description="A tracker has one category at most. Drag them into the order they are grouped in."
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
        <CategoryList
          categories={categories}
          countOf={(id) => countOf(id).active}
          onEdit={(id) => setOpen({ mode: 'edit', id })}
        />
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

/**
 * The categories as a list that is reordered by dragging a row's handle, or with the arrow keys
 * on it. Throw's status list, which this follows.
 */
function CategoryList({
  categories,
  countOf,
  onEdit,
}: {
  categories: Category[];
  countOf: (id: string) => number;
  onEdit: (id: string) => void;
}) {
  const key = categories.map(({ id }) => id).join();
  // The order a drag left, held until the write reaches the collection so a dropped row does
  // not jump back for a frame. `basis` is the collection's order it was made from.
  const [held, setHeld] = useState<{ order: Category[]; basis: string } | null>(null);
  if (held && held.basis !== key) setHeld(null);
  const rows = held && held.basis === key ? held.order : categories;
  const latest = useRef(rows);
  latest.current = rows;
  const list = useRef<HTMLUListElement>(null);
  const movable = categories.length > 1;
  // The handle moved with the keyboard, so focus stays on it as its row changes place.
  const stepped = useRef<string | null>(null);

  useLayoutEffect(() => {
    const id = stepped.current;
    if (!id) return;
    stepped.current = null;
    list.current?.querySelector<HTMLElement>(`[data-handle="${id}"]`)?.focus();
  });

  function settle(category: Category, order: readonly Category[]) {
    const index = order.findIndex(({ id }) => id === category.id);
    if (index === categories.findIndex(({ id }) => id === category.id)) {
      setHeld(null);
      return;
    }
    setHeld({ order: [...order], basis: key });
    try {
      moveCategory(category.id, index);
    } catch {
      // `write` has said why; the list goes back to the collection's order.
      setHeld(null);
    }
  }

  function step(category: Category, by: 1 | -1) {
    const from = rows.findIndex(({ id }) => id === category.id);
    const to = from + by;
    if (from < 0 || to < 0 || to >= rows.length) return;
    const next = [...rows];
    next.splice(from, 1);
    next.splice(to, 0, category);
    haptics.selection();
    stepped.current = category.id;
    settle(category, next);
  }

  return (
    <Reorder.Group
      ref={list}
      as="ul"
      axis="y"
      values={rows}
      onReorder={(next: Category[]) => {
        if (next.some((category, index) => category.id !== rows[index]?.id)) haptics.selection();
        setHeld({ order: next, basis: key });
      }}
      className="flex flex-col divide-y divide-foreground/[0.06]"
    >
      {rows.map((category) => (
        <CategoryRow
          key={category.id}
          category={category}
          count={countOf(category.id)}
          movable={movable}
          list={list}
          onEdit={() => onEdit(category.id)}
          onStep={(by) => step(category, by)}
          onDrop={() => settle(category, latest.current)}
        />
      ))}
    </Reorder.Group>
  );
}

function CategoryRow({
  category,
  count,
  movable,
  list,
  onEdit,
  onStep,
  onDrop,
}: {
  category: Category;
  count: number;
  movable: boolean;
  /** The list, which a dragged row stays within. */
  list: RefObject<HTMLUListElement | null>;
  onEdit: () => void;
  onStep: (by: 1 | -1) => void;
  onDrop: () => void;
}) {
  const controls = useDragControls();
  const [dragging, setDragging] = useState(false);
  return (
    <Reorder.Item
      as="li"
      value={category}
      dragListener={false}
      dragControls={controls}
      dragConstraints={list}
      dragElastic={0.1}
      onDragStart={() => setDragging(true)}
      onDragEnd={() => {
        setDragging(false);
        onDrop();
      }}
      className={cn(
        'relative flex min-h-14 items-center gap-1 py-1.5 pr-1 pl-2 first:rounded-t-2xl last:rounded-b-2xl',
        dragging && 'z-10 rounded-2xl bg-popover shadow-lg',
      )}
    >
      <button
        type="button"
        aria-label={`Edit ${category.name}`}
        onClick={onEdit}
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
          <span className="block text-muted-foreground text-xs">{trackerCountText(count)}</span>
        </span>
        <Pencil className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      </button>
      {movable && <MoveHandle category={category} controls={controls} onStep={onStep} />}
    </Reorder.Item>
  );
}

/**
 * Only the handle starts a drag, so the rest of the row scrolls the page on a touch screen.
 * Focused, the arrow keys move the category instead.
 */
function MoveHandle({
  category,
  controls,
  onStep,
}: {
  category: Category;
  controls: DragControls;
  onStep: (by: 1 | -1) => void;
}) {
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const by = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (!by) return;
    event.preventDefault();
    onStep(by);
  };
  return (
    <Hint label="Drag, or use the arrow keys, to reorder">
      <button
        type="button"
        aria-label={`Reorder ${category.name}`}
        data-handle={category.id}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          haptics.longPress();
          controls.start(event);
        }}
        onKeyDown={onKeyDown}
        className="flex size-11 shrink-0 cursor-grab touch-none items-center justify-center rounded-xl text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/70 active:cursor-grabbing"
      >
        <GripVertical className="size-4" aria-hidden />
      </button>
    </Hint>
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
