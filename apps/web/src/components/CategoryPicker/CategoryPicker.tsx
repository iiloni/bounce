import type { Color } from '@bounce/shared';
import { Plus } from 'lucide-react';
import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import { CategoryAppearance } from '@/components/CategoryAppearance/CategoryAppearance';
import { CategoryIcon } from '@/components/CategoryIcon/CategoryIcon';
import { ChoiceGroup, pill } from '@/components/ChoiceGroup/ChoiceGroup';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { createCategory } from '@/lib/categories';
import { useCategories } from '@/lib/collections';
import { haptics } from '@/lib/haptics';
import { cn } from '@/lib/utils';

/**
 * A category's icon in its color, as it marks the category everywhere: a dot of the color when
 * it has no icon, and nothing when it has neither.
 */
export function CategoryMark({
  icon,
  color,
  className,
}: {
  icon: string | null;
  color: Color | null;
  className?: string;
}) {
  if (icon === null && color === null) return null;
  return (
    <span
      data-color={color ?? undefined}
      className={cn(
        'flex size-4 shrink-0 items-center justify-center',
        color ? 'text-tint-accent' : 'text-muted-foreground',
        className,
      )}
    >
      {icon === null ? (
        <span aria-hidden className="size-2.5 rounded-full bg-current" />
      ) : (
        <CategoryIcon name={icon} className="size-4" />
      )}
    </span>
  );
}

const NONE = '';

/**
 * The tracker's one category, or none, with a way to make one in place: a name and, if wanted,
 * a color and an icon (`docs/spec.md`, "Organization").
 */
export function CategoryPicker({
  value,
  onChange,
}: {
  value: string | null;
  onChange: (id: string | null) => void;
}) {
  const name = useId();
  const { categories } = useCategories();
  const { creating, open, close, opener } = useInlineForm();
  return (
    <ChoiceGroup
      legend="Category"
      name={name}
      stretch={false}
      value={value ?? NONE}
      onChange={(id) => onChange(id === NONE ? null : id)}
      options={[
        { value: NONE, label: 'None', name: 'No category' },
        ...categories.map((category) => ({
          value: category.id,
          label: (
            <span className="flex min-w-0 items-center gap-1.5">
              <CategoryMark icon={category.icon} color={category.color} />
              <span className="truncate">{category.name}</span>
            </span>
          ),
          name: category.name,
        })),
      ]}
      after={
        !creating && (
          <button
            ref={opener}
            type="button"
            className={cn(pill, 'gap-1 text-muted-foreground')}
            onClick={open}
          >
            <Plus className="size-4" aria-hidden />
            New category
          </button>
        )
      }
      below={
        creating && (
          <NewCategory
            onCancel={close}
            onCreated={(id) => {
              onChange(id);
              close();
            }}
          />
        )
      }
    />
  );
}

/**
 * A form that a button opens in place of itself, such as one that makes a category. Focus goes
 * back to the button when it closes.
 */
export function useInlineForm() {
  const [creating, setCreating] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const returning = useRef(false);
  useEffect(() => {
    if (creating || !returning.current) return;
    returning.current = false;
    opener.current?.focus();
  }, [creating]);
  return {
    creating,
    opener,
    open: () => {
      haptics.toggle();
      setCreating(true);
    },
    close: () => {
      returning.current = true;
      setCreating(false);
    },
  };
}

/** Escape in a form inside another closes the inner form only. */
export function escapeCancels(cancel: () => void) {
  return (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    cancel();
  };
}

/** Enter in a field of a form inside another form adds, rather than sending the outer one. */
export function enterAdds(add: () => void) {
  return (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
    event.preventDefault();
    add();
  };
}

function NewCategory({
  onCreated,
  onCancel,
}: {
  onCreated: (id: string) => void;
  onCancel: () => void;
}) {
  const { categories } = useCategories();
  const [name, setName] = useState('');
  const [color, setColor] = useState<Color | null>(null);
  const [icon, setIcon] = useState<string | null>(null);
  function add() {
    const trimmed = name.trim();
    if (!trimmed) return;
    haptics.success();
    // The same name again picks the category that has it rather than making a twin.
    const existing = categories.find((category) => sameName(category.name, trimmed));
    onCreated(existing?.id ?? createCategory(trimmed, { color, icon }));
  }
  return (
    // Not a form: it sits inside the tracker's.
    <fieldset
      onKeyDown={escapeCancels(onCancel)}
      className="mt-1 flex flex-col gap-3 rounded-2xl bg-foreground/[0.04] p-3"
    >
      <legend className="sr-only">Add a category</legend>
      {/* biome-ignore lint/a11y/noLabelWithoutControl: the control is its child. */}
      <label className="flex flex-col gap-1 text-muted-foreground text-xs">
        Category name
        <Input
          autoFocus
          value={name}
          maxLength={100}
          enterKeyHint="done"
          onChange={(event) => setName(event.target.value)}
          onKeyDown={enterAdds(add)}
        />
      </label>
      <CategoryAppearance
        color={color}
        icon={icon}
        onColorChange={setColor}
        onIconChange={setIcon}
      />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="button" variant="outline" disabled={!name.trim()} onClick={add}>
          Add category
        </Button>
      </div>
    </fieldset>
  );
}

/** Whether two names are the same to a reader: case and spacing aside. */
export function sameName(a: string, b: string) {
  const plain = (name: string) => name.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
  return plain(a) === plain(b);
}
