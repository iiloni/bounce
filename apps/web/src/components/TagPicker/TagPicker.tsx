import type { Tag } from '@bounce/shared';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import {
  enterAdds,
  escapeCancels,
  sameName,
  useInlineForm,
} from '@/components/CategoryPicker/CategoryPicker';
import { ChoiceToggles, pill } from '@/components/ChoiceGroup/ChoiceGroup';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { haptics } from '@/lib/haptics';
import { createTag, useTags } from '@/lib/tags';
import { cn } from '@/lib/utils';

/** Any number of the home's flat, freeform tags, with a way to make one in place. */
export function TagPicker({
  value,
  onChange,
}: {
  value: readonly string[];
  onChange: (ids: string[]) => void;
}) {
  const { tags } = useTags();
  const { creating, open, close, opener } = useInlineForm();
  return (
    <ChoiceToggles
      legend="Tags"
      values={value}
      onChange={onChange}
      options={tags.map((tag) => ({ value: tag.id, label: tag.name }))}
      after={
        !creating && (
          <button
            ref={opener}
            type="button"
            className={cn(pill, 'gap-1 text-muted-foreground')}
            onClick={open}
          >
            <Plus className="size-4" aria-hidden />
            New tag
          </button>
        )
      }
      below={
        creating && (
          <NewTag
            tags={tags}
            onCancel={close}
            onCreated={(id) => {
              if (!value.includes(id)) onChange([...value, id]);
              close();
            }}
          />
        )
      }
    />
  );
}

function NewTag({
  tags,
  onCreated,
  onCancel,
}: {
  tags: readonly Tag[];
  onCreated: (id: string) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState('');
  function add() {
    const trimmed = name.trim();
    if (!trimmed) return;
    haptics.success();
    // The same name again picks the tag that has it rather than making a twin.
    onCreated(tags.find((tag) => sameName(tag.name, trimmed))?.id ?? createTag(trimmed));
  }
  return (
    // Not a form: it sits inside the tracker's.
    <fieldset onKeyDown={escapeCancels(onCancel)} className="mt-1 flex items-end gap-2">
      <legend className="sr-only">Add a tag</legend>
      {/* biome-ignore lint/a11y/noLabelWithoutControl: the control is its child. */}
      <label className="flex min-w-0 flex-1 flex-col gap-1 text-muted-foreground text-xs">
        Tag name
        <Input
          autoFocus
          value={name}
          maxLength={100}
          enterKeyHint="done"
          onChange={(event) => setName(event.target.value)}
          onKeyDown={enterAdds(add)}
        />
      </label>
      <Button type="button" variant="ghost" onClick={onCancel}>
        Cancel
      </Button>
      <Button type="button" variant="outline" disabled={!name.trim()} onClick={add}>
        Add tag
      </Button>
    </fieldset>
  );
}
