import type { ReactNode } from 'react';
import { haptics } from '@/lib/haptics';
import { cn } from '@/lib/utils';

export type Choice<T extends string> = {
  value: T;
  label: ReactNode;
  /** The option's name for assistive technology, when its label is not text or is shortened. */
  name?: string;
};

export const pill =
  'relative flex min-h-11 min-w-0 cursor-pointer select-none items-center justify-center rounded-xl bg-foreground/[0.05] px-3 text-center text-sm transition-colors duration-200 hover:bg-foreground/[0.08] has-checked:glass-chosen has-checked:font-medium has-focus-visible:ring-2 has-focus-visible:ring-ring/70 has-focus-visible:ring-inset has-disabled:cursor-default has-disabled:opacity-40';

type GroupProps = {
  /** Names the group. Hidden when the surrounding text already says it. */
  legend: string;
  hideLegend?: boolean;
  /** Under the legend, for what the choice means. */
  description?: ReactNode;
  className?: string;
  /** For the row the options sit in. */
  optionsClassName?: string;
  /** At the end of the row, such as a button that adds an option. */
  after?: ReactNode;
  /** Below the row, such as the form that button opens. */
  below?: ReactNode;
};

function Group({
  legend,
  hideLegend,
  description,
  className,
  optionsClassName,
  after,
  below,
  children,
}: GroupProps & { children: ReactNode }) {
  return (
    <fieldset className={cn('flex min-w-0 flex-col gap-1.5', className)}>
      <legend className={cn('mb-1.5 text-muted-foreground text-xs', hideLegend && 'sr-only')}>
        {legend}
      </legend>
      <div className={cn('flex flex-wrap gap-1.5', optionsClassName)}>
        {children}
        {after}
      </div>
      {below}
      {description && <p className="text-muted-foreground text-xs">{description}</p>}
    </fieldset>
  );
}

/**
 * One of a few options, as a row of pills: radio buttons underneath, so arrow keys move
 * between them and a screen reader announces the set.
 */
export function ChoiceGroup<T extends string>({
  value,
  onChange,
  options,
  name,
  stretch = true,
  ...group
}: GroupProps & {
  /** Whether the pills share the row's width, as a segmented control's do. */
  stretch?: boolean;
  value: T;
  onChange: (value: T) => void;
  options: readonly Choice<T>[];
  /** The radio group's form name, unique in the form. */
  name: string;
}) {
  return (
    <Group {...group}>
      {options.map((option) => (
        <label key={option.value} className={cn(pill, stretch && 'flex-1')}>
          <input
            type="radio"
            name={name}
            value={option.value}
            aria-label={option.name}
            checked={option.value === value}
            onChange={() => {
              haptics.selection();
              onChange(option.value);
            }}
            className="sr-only"
          />
          {option.label}
        </label>
      ))}
    </Group>
  );
}

/** Any number of options, as pills that each turn on and off: checkboxes underneath. */
export function ChoiceToggles<T extends string>({
  values,
  onChange,
  options,
  minimum = 0,
  ...group
}: GroupProps & {
  values: readonly T[];
  /** The new set, in the options' order. */
  onChange: (values: T[]) => void;
  options: readonly Choice<T>[];
  /** How many must stay on: the last of them cannot be turned off. */
  minimum?: number;
}) {
  return (
    <Group {...group}>
      {options.map((option) => {
        const checked = values.includes(option.value);
        return (
          <label key={option.value} className={pill}>
            <input
              type="checkbox"
              value={option.value}
              aria-label={option.name}
              checked={checked}
              disabled={checked && values.length <= minimum}
              onChange={(event) => {
                haptics.selection();
                const on = event.target.checked;
                onChange(
                  options
                    .map((each) => each.value)
                    .filter((each) => (each === option.value ? on : values.includes(each))),
                );
              }}
              className="sr-only"
            />
            {option.label}
          </label>
        );
      })}
    </Group>
  );
}
