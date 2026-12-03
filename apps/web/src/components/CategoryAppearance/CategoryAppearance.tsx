import { COLORS, type Color } from '@bounce/shared';
import { Ban, Check } from 'lucide-react';
import { useId } from 'react';
import { CATEGORY_ICONS, CategoryIcon, iconName } from '@/components/CategoryIcon/CategoryIcon';
import { haptics } from '@/lib/haptics';
import { cn } from '@/lib/utils';

export function colorName(color: Color) {
  return color === 'dark-blue' ? 'Indigo' : color.charAt(0).toUpperCase() + color.slice(1);
}

/**
 * A category's color and icon, each optional. The icons are drawn in the chosen color, so the
 * pair can be judged together. Used where a category is made in place and where it is managed.
 */
export function CategoryAppearance({
  color,
  icon,
  onColorChange,
  onIconChange,
}: {
  color: Color | null;
  icon: string | null;
  onColorChange: (color: Color | null) => void;
  onIconChange: (icon: string | null) => void;
}) {
  const ids = useId();
  return (
    <>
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
                    onColorChange(each);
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
                    onIconChange(each);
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
    </>
  );
}
