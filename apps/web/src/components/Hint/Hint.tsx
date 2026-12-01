import { Capacitor } from '@capacitor/core';
import { Slot } from 'radix-ui';
import type { HTMLAttributes, ReactElement, Ref } from 'react';
import { useState } from 'react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

export type HintSide = 'top' | 'right' | 'bottom' | 'left';

/**
 * Throw's tooltip around one element, in place of a native `title`. It opens on hover and on
 * keyboard focus only: Radix ignores touch, so a tap, a long press or a swipe never shows one,
 * and Android's app (where a tap focuses) leaves it out.
 *
 * Other props and the ref pass to the element, so a Hint can itself be the child of an
 * `asChild` trigger, such as a menu's.
 */
export function Hint({
  label,
  children,
  side = 'top',
  disabled = false,
  ref,
  onPointerMove,
  onFocus,
  ...props
}: Omit<HTMLAttributes<HTMLElement>, 'children'> & {
  ref?: Ref<HTMLElement>;
  label: string;
  /** One element that takes a ref and forwards its props. */
  children: ReactElement;
  side?: HintSide;
  /** Leaves the hint out while keeping the element mounted, so a focused one keeps focus. */
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  if (Capacitor.getPlatform() === 'android')
    return (
      <Slot.Root {...props} onPointerMove={onPointerMove} onFocus={onFocus} ref={ref}>
        {children}
      </Slot.Root>
    );
  return (
    <Tooltip open={open && !disabled} onOpenChange={(next) => setOpen(next && !disabled)}>
      <TooltipTrigger
        {...props}
        asChild
        ref={ref as Ref<HTMLButtonElement>}
        // Holding a button down is a drag, which must not stop to explain it.
        onPointerMove={(event) => {
          onPointerMove?.(event);
          if (event.buttons) event.preventDefault();
        }}
        // Focus returned by a menu or dialog the pointer closed is not a request for a hint;
        // focus from the keyboard is.
        onFocus={(event) => {
          onFocus?.(event);
          if (!event.currentTarget.matches(':focus-visible')) event.preventDefault();
        }}
      >
        {children}
      </TooltipTrigger>
      <TooltipContent side={side}>{label}</TooltipContent>
    </Tooltip>
  );
}
