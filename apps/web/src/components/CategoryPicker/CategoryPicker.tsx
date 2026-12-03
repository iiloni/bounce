import { COLORS, type Color } from '@bounce/shared';
import { Ban, Check, Plus } from 'lucide-react';
import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import {
  CATEGORY_ICONS,
  CategoryIcon,
  type CategoryIconName,
  iconName,
} from '@/components/CategoryIcon/CategoryIcon';
import { ChoiceGroup, pill } from '@/components/ChoiceGroup/ChoiceGroup';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { createCategory } from '@/lib/categories';
import { useCategories } from '@/lib/collections';
import { haptics } from '@/lib/haptics';
import { cn } from '@/lib/utils';

export function colorName(color: Color) {
  return color === 'dark-blue' ? 'Indigo' : color.charAt(0).toUpperCase() + color.slice(1);
}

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

/**
 * Escape in a form inside another surface closes the form only. `BottomSheet` leaves an Escape
 * from inside `data-own-escape` to it.
 */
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
  const ids = useId();
  const [name, setName] = useState('');
  const [color, setColor] = useState<Color | null>(null);
  const [icon, setIcon] = useState<CategoryIconName | null>(null);
  function add() {
    if (!name.trim()) return;
    haptics.success();
    onCreated(createCategory(name.trim(), { color, icon }));
  }
  return (
    // Not a form: it sits inside the tracker's.
    <fieldset
      data-own-escape=""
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
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1.5 text-muted-foreground text-xs">Color</legend>
        <div className="grid grid-cols-6 justify-items-center gap-2 sm:grid-cols-9">
          {[null, ...COLORS].map((each) => {
            const label = each === null ? 'No color' : colorName(each);
            return (
              <label
                key={label}
                title={label}
                data-color={each ?? undefined}
                className={cn(
                  'relative flex size-10 cursor-pointer items-center justify-center rounded-full border has-focus-visible:ring-[3px] has-focus-visible:ring-ring/50',
                  each === null ? 'bg-muted text-muted-foreground' : 'bg-tint text-tint-accent',
                  each === color
                    ? 'border-foreground/70 ring-2 ring-foreground/15'
                    : 'border-foreground/10',
                )}
              >
                <input
                  type="radio"
                  name={`${ids}-color`}
                  aria-label={label}
                  checked={each === color}
                  onChange={() => {
                    haptics.selection();
                    setColor(each);
                  }}
                  className="sr-only"
                />
                {each === null ? (
                  <Ban className="size-4" aria-hidden />
                ) : (
                  each === color && <Check className="size-4" aria-hidden />
                )}
              </label>
            );
          })}
        </div>
      </fieldset>
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1.5 text-muted-foreground text-xs">Icon</legend>
        <div
          data-color={color ?? undefined}
          className="grid max-h-36 grid-cols-6 justify-items-center gap-1 overflow-y-auto overscroll-contain sm:grid-cols-9"
        >
          {[null, ...CATEGORY_ICONS].map((each) => {
            const label = each === null ? 'No icon' : iconName(each);
            return (
              <label
                key={label}
                title={label}
                className={cn(
                  'relative flex size-10 cursor-pointer items-center justify-center rounded-xl has-focus-visible:ring-2 has-focus-visible:ring-ring/70',
                  each === icon ? 'glass-chosen' : 'hover:bg-foreground/[0.06]',
                  color ? 'text-tint-accent' : 'text-muted-foreground',
                )}
              >
                <input
                  type="radio"
                  name={`${ids}-icon`}
                  aria-label={label}
                  checked={each === icon}
                  onChange={() => {
                    haptics.selection();
                    setIcon(each);
                  }}
                  className="sr-only"
                />
                {each === null ? (
                  <Ban className="size-4" aria-hidden />
                ) : (
                  <CategoryIcon name={each} className="size-4" />
                )}
              </label>
            );
          })}
        </div>
      </fieldset>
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
