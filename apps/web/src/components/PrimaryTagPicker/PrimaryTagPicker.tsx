import { COLORS, type Color, TAG_ICONS, type Tag, type TagIconName } from '@bounce/shared';
import { Ban, Check, Plus } from 'lucide-react';
import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import { ChoiceGroup, pill } from '@/components/ChoiceGroup/ChoiceGroup';
import { iconName, TagIcon } from '@/components/TagIcon/TagIcon';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { haptics } from '@/lib/haptics';
import { createTag, useTags } from '@/lib/tags';
import { cn } from '@/lib/utils';

export function colorName(color: Color) {
  return color === 'dark-blue' ? 'Indigo' : color.charAt(0).toUpperCase() + color.slice(1);
}

/**
 * A tag's icon in its color, as it marks the tag everywhere: a dot of the color when
 * it has no icon, and nothing when it has neither.
 */
export function PrimaryTagMark({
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
        <TagIcon name={icon} className="size-4" />
      )}
    </span>
  );
}

/** useTags returns parents before their children, including during partial sync. */
export function tagOptions(tags: readonly Tag[]) {
  const byId = new Map<string, { name: string; root: Tag | undefined }>();
  return tags.map((tag) => {
    const parent = tag.parentId ? byId.get(tag.parentId) : undefined;
    const root = tag.parentId === null ? tag : parent?.root;
    const name = parent ? `${parent.name} / ${tag.name}` : tag.name;
    byId.set(tag.id, { name, root });
    return { value: tag.id, name, root };
  });
}

const NONE = '';

/**
 * The tracker's one tag, or none, with a way to make one in place: a name and, if wanted,
 * a color and an icon (`docs/spec.md`, "Organization").
 */
export function PrimaryTagPicker({
  value,
  onChange,
}: {
  value: string | null;
  onChange: (id: string | null) => void;
}) {
  const name = useId();
  const { tags } = useTags();
  const { creating, open, close, opener } = useInlineForm();
  return (
    <ChoiceGroup
      legend="Primary tag"
      name={name}
      stretch={false}
      value={value ?? NONE}
      onChange={(id) => onChange(id === NONE ? null : id)}
      options={[
        { value: NONE, label: 'None', name: 'No primary tag' },
        ...tagOptions(tags).map(({ value, name, root }) => ({
          value,
          label: (
            <span className="flex min-w-0 items-center gap-1.5">
              <PrimaryTagMark icon={root?.icon ?? null} color={root?.color ?? null} />
              <span className="truncate">{name}</span>
            </span>
          ),
          name,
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
            New primary tag
          </button>
        )
      }
      below={
        creating && (
          <NewPrimaryTag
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
 * A form that a button opens in place of itself, such as one that makes a tag. Focus goes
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

function NewPrimaryTag({
  onCreated,
  onCancel,
}: {
  onCreated: (id: string) => void;
  onCancel: () => void;
}) {
  const { tags } = useTags();
  const ids = useId();
  const [name, setName] = useState('');
  const [color, setColor] = useState<Color | null>(null);
  const [icon, setIcon] = useState<TagIconName | null>(null);
  function add() {
    if (!name.trim()) return;
    haptics.success();
    onCreated(createTag(name.trim(), { color, icon }));
  }
  return (
    // Not a form: it sits inside the tracker's.
    <fieldset
      onKeyDown={escapeCancels(onCancel)}
      className="mt-1 flex flex-col gap-3 rounded-2xl bg-foreground/[0.04] p-3"
    >
      <legend className="sr-only">Add a tag</legend>
      {/* biome-ignore lint/a11y/noLabelWithoutControl: the control is its child. */}
      <label className="flex flex-col gap-1 text-muted-foreground text-xs">
        Primary tag name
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
          {[null, ...COLORS.filter((color) => !tags.some((tag) => tag.color === color))].map(
            (each) => {
              const label = each === null ? 'No color' : colorName(each);
              return (
                <label
                  key={label}
                  title={label}
                  data-color={each ?? undefined}
                  className={cn(
                    'relative flex h-11 w-full max-w-11 cursor-pointer items-center justify-center rounded-full border has-focus-visible:ring-[3px] has-focus-visible:ring-ring/50',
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
            },
          )}
        </div>
      </fieldset>
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1.5 text-muted-foreground text-xs">Icon</legend>
        <div
          data-color={color ?? undefined}
          className="grid max-h-36 grid-cols-6 justify-items-center gap-1 overflow-y-auto overscroll-contain sm:grid-cols-9"
        >
          {[null, ...TAG_ICONS].map((each) => {
            const label = each === null ? 'No icon' : iconName(each);
            return (
              <label
                key={label}
                title={label}
                className={cn(
                  'relative flex h-11 w-full max-w-11 cursor-pointer items-center justify-center rounded-xl has-focus-visible:ring-2 has-focus-visible:ring-ring/70',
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
                  <TagIcon name={each} className="size-4" />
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
          Add primary tag
        </Button>
      </div>
    </fieldset>
  );
}
