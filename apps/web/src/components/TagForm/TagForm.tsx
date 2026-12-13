import { type Color, TAG_ICONS, type Tag, tagPath, tagSubtreeIds, tagTree } from '@bounce/shared';
import { X } from 'lucide-react';
import {
  type FormEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useMemo,
  useState,
} from 'react';
import { ZodError } from 'zod';
import { ColorPicker } from '@/components/ColorPicker/ColorPicker';
import { Hint } from '@/components/Hint/Hint';
import { iconName, TagIcon } from '@/components/TagIcon/TagIcon';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { haptics } from '@/lib/haptics';
import { createTag, updateTag } from '@/lib/tags';
import { holdUpdateReload } from '@/lib/useUpdateReloadBlocked';
import { cn } from '@/lib/utils';

const select =
  'h-11 w-full min-w-0 rounded-xl border border-input bg-background px-2 font-normal text-base text-foreground outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 md:text-sm';

export type TagEditorProps = {
  tags: readonly Tag[];
  /** A new tag may start under a parent, or with a color, such as one no root holds yet. */
  initial: { tag?: Tag; parentId: string | null; color?: Tag['color'] };
  onDone: () => void;
  /** Called with a new tag's id, so the picker that asked for it can assign it. */
  onCreated?: (id: string) => void;
  nameRef?: RefObject<HTMLInputElement | null>;
};

/**
 * Throw's tag editor, after Catch's: a name, a parent, and for a top-level tag a color and an
 * icon its whole branch shows. It is content only, with no sheet of its own, so Settings and
 * a picker can each host it.
 */
export function TagEditor({ tags, initial, onDone, onCreated, nameRef }: TagEditorProps) {
  const nameId = useId();
  const parentFieldId = useId();
  const [name, setName] = useState(initial.tag?.name ?? '');
  const [parentId, setParentId] = useState(initial.parentId);
  const [color, setColor] = useState<Tag['color']>(
    initial.tag ? initial.tag.color : (initial.color ?? null),
  );
  const [icon, setIcon] = useState<Tag['icon']>(initial.tag?.icon ?? null);
  const [iconSearch, setIconSearch] = useState('');
  const [error, setError] = useState('');
  const fields = {
    name: name.trim(),
    parentId,
    color: parentId ? null : color,
    icon: parentId ? null : icon,
  };
  // Only what changed is sent, so an edit leaves alone what another device changed meanwhile.
  const changes: Partial<typeof fields> = initial.tag
    ? Object.fromEntries(
        Object.entries(fields).filter(
          ([field, value]) => initial.tag?.[field as keyof typeof fields] !== value,
        ),
      )
    : fields;
  const dirty = initial.tag ? Object.keys(changes).length > 0 : fields.name !== '';
  useEffect(() => (dirty ? holdUpdateReload() : undefined), [dirty]);

  // A tag cannot go under itself or its own branch.
  const parents = useMemo(() => {
    const excluded = initial.tag ? tagSubtreeIds(tags, initial.tag.id) : new Set<string>();
    return tagTree(tags).flatMap(({ tag }) =>
      excluded.has(tag.id)
        ? []
        : [
            {
              id: tag.id,
              label: tagPath(tags, tag.id)
                .map((each) => each.name)
                .join(' / '),
            },
          ],
    );
  }, [tags, initial.tag]);
  // Only roots hold a color, so each taken color has one owner, shown on its swatch.
  const owners = useMemo(
    () =>
      new Map(
        tags.flatMap((tag) =>
          tag.id !== initial.tag?.id && tag.color ? [[tag.color, tag] as const] : [],
        ),
      ) as ReadonlyMap<Color, Tag>,
    [tags, initial.tag],
  );
  const wanted = iconSearch.trim().toLowerCase();
  const icons = TAG_ICONS.filter(
    (value) => iconName(value).toLowerCase().includes(wanted) || value.includes(wanted),
  );

  function save(event: FormEvent) {
    event.preventDefault();
    // It may sit in a sheet over another form, such as a tracker's, which must not send too.
    event.stopPropagation();
    if (!fields.name) {
      setError('Give the tag a name.');
      return;
    }
    try {
      if (initial.tag) {
        if (Object.keys(changes).length) updateTag(initial.tag.id, changes);
      } else {
        // Not `onCreated?.(createTag(…))`: an absent callback would skip the write too.
        const id = createTag(fields.name, fields);
        onCreated?.(id);
      }
    } catch (error) {
      setError(
        error instanceof ZodError
          ? 'Check the tag details.'
          : error instanceof Error
            ? error.message
            : 'Check the tag details.',
      );
      return;
    }
    haptics.success();
    onDone();
  }

  return (
    <form onSubmit={save} className="flex min-w-0 flex-col gap-4 pb-2">
      <p className="text-muted-foreground text-sm">
        {parentId
          ? 'It shows its top-level tag’s color and icon.'
          : 'A tracker whose primary tag is in this branch shows its color.'}
      </p>
      <label htmlFor={nameId} className="flex flex-col gap-1.5 font-medium text-sm">
        Name
        <Input
          id={nameId}
          ref={nameRef}
          value={name}
          required
          maxLength={100}
          enterKeyHint="done"
          onChange={(event) => {
            setName(event.target.value);
            setError('');
          }}
          className="h-11 rounded-xl"
        />
      </label>
      <label htmlFor={parentFieldId} className="flex flex-col gap-1.5 font-medium text-sm">
        Parent tag
        <select
          id={parentFieldId}
          value={parentId ?? ''}
          className={select}
          onChange={(event) => {
            setParentId(event.target.value || null);
            setError('');
          }}
        >
          <option value="">None (top level)</option>
          {parents.map((option) => (
            <option key={option.id} value={option.id}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
      {!parentId && (
        <>
          <ColorPicker
            value={color}
            owners={owners}
            onChange={(next) => {
              setColor(next);
              setError('');
            }}
          />
          <fieldset className="min-w-0">
            <legend className="mb-2 font-medium text-sm">Icon</legend>
            <Input
              aria-label="Find icons"
              placeholder="Find icons"
              value={iconSearch}
              onChange={(event) => setIconSearch(event.target.value)}
              className="mb-2 h-10 rounded-xl"
            />
            <div
              data-color={color ?? undefined}
              className="grid max-h-36 grid-cols-6 gap-1 overflow-y-auto overscroll-contain p-1"
            >
              <IconChoice
                label="No icon"
                pressed={icon === null}
                onClick={() => setIcon(null)}
                color={color}
              >
                <X className="size-4" aria-hidden />
              </IconChoice>
              {icons.map((value) => (
                <IconChoice
                  key={value}
                  label={iconName(value)}
                  pressed={icon === value}
                  onClick={() => setIcon(value)}
                  color={color}
                >
                  <TagIcon name={value} className="size-5" />
                </IconChoice>
              ))}
            </div>
          </fieldset>
        </>
      )}
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" className="h-11 rounded-full" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" className="h-11 rounded-full">
          Save tag
        </Button>
      </div>
    </form>
  );
}

function IconChoice({
  label,
  pressed,
  color,
  onClick,
  children,
}: {
  label: string;
  pressed: boolean;
  color: Color | null;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Hint label={label}>
      <button
        type="button"
        aria-label={label}
        aria-pressed={pressed}
        onClick={() => {
          if (!pressed) haptics.selection();
          onClick();
        }}
        className={cn(
          'flex h-11 items-center justify-center rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring',
          color ? 'text-tint-accent' : 'text-muted-foreground',
          pressed ? 'glass-chosen' : 'hover:bg-foreground/[0.06]',
        )}
      >
        {children}
      </button>
    </Hint>
  );
}
