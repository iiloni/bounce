import { COLORS, type Color, type Tag } from '@bounce/shared';
import { Slash } from 'lucide-react';
import { Swatch } from '@/components/Swatch/Swatch';
import { TagIcon } from '@/components/TagIcon/TagIcon';
import { haptics } from '@/lib/haptics';

export function colorName(color: Color) {
  return color === 'dark-blue' ? 'Indigo' : color.charAt(0).toUpperCase() + color.slice(1);
}

/**
 * A top-level tag's color, or none. A color belongs to one top-level tag in a home
 * (`tagWriteIssue`), so one another tag holds is shown with that tag's icon and cannot be
 * picked; its hint says which tag has it.
 */
export function ColorPicker({
  value,
  onChange,
  owners,
}: {
  value: Color | null;
  onChange: (color: Color | null) => void;
  /** The tag holding each color taken by another tag. */
  owners: ReadonlyMap<Color, Pick<Tag, 'name' | 'icon'>>;
}) {
  const pick = (color: Color | null) => {
    if (color === value) return;
    haptics.selection();
    onChange(color);
  };
  return (
    <fieldset>
      <legend className="mb-2 font-medium text-sm">Color</legend>
      <div className="grid grid-cols-6 justify-items-center gap-2">
        <Swatch label="No color" pressed={value === null} onClick={() => pick(null)}>
          <Slash className="size-4" aria-hidden />
        </Swatch>
        {COLORS.map((color) => {
          const owner = owners.get(color);
          return (
            <Swatch
              key={color}
              color={color}
              label={colorName(color)}
              hint={owner ? `${colorName(color)}: already used by ${owner.name}` : colorName(color)}
              pressed={value === color}
              unavailable={!!owner}
              onClick={() => pick(color)}
            >
              {owner && <TagIcon name={owner.icon} className="size-5 text-foreground" />}
            </Swatch>
          );
        })}
      </div>
    </fieldset>
  );
}
