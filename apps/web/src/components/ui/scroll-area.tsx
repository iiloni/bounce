import { ScrollArea as ScrollAreaPrimitive } from 'radix-ui';
import type * as React from 'react';
import { cn } from '@/lib/utils';

/** Catch's overlay scrollbars: a thin rounded thumb drawn over the content, never beside it. */
function ScrollArea({
  className,
  type = 'hover',
  ...props
}: React.ComponentProps<typeof ScrollAreaPrimitive.Root>) {
  return (
    <ScrollAreaPrimitive.Root
      data-slot="scroll-area"
      type={type}
      className={cn('relative min-h-0 min-w-0', className)}
      {...props}
    />
  );
}

function ScrollAreaViewport({
  className,
  ...props
}: React.ComponentProps<typeof ScrollAreaPrimitive.Viewport>) {
  return (
    <ScrollAreaPrimitive.Viewport
      data-slot="scroll-area-viewport"
      // Replace Radix's table wrapper so content wraps and a short list can fill the area.
      className={cn(
        'size-full rounded-[inherit] overscroll-y-contain outline-none focus-visible:ring-2 focus-visible:ring-ring [&>div]:min-h-full [&>div]:flex-col [&>div]:!flex',
        className,
      )}
      {...props}
    />
  );
}

function ScrollBar({
  className,
  orientation = 'vertical',
  style,
  onMouseDown,
  ...props
}: React.ComponentProps<typeof ScrollAreaPrimitive.ScrollAreaScrollbar>) {
  return (
    <ScrollAreaPrimitive.ScrollAreaScrollbar
      data-slot="scroll-area-scrollbar"
      orientation={orientation}
      className={cn(
        // Touch screens scroll by touch; a bar there is only noise.
        'group z-10 flex touch-none select-none p-[3px] transition-opacity duration-200 data-[state=hidden]:opacity-0 pointer-coarse:hidden',
        orientation === 'vertical' ? 'w-3' : 'h-3 flex-col',
        className,
      )}
      style={{
        ...(orientation === 'vertical'
          ? {
              top: 'var(--scrollbar-inset, 0px)',
              bottom: 'var(--scrollbar-inset, 0px)',
              right: 'var(--scrollbar-edge, 0px)',
            }
          : {
              left: 'var(--scrollbar-inset, 0px)',
              right: 'var(--scrollbar-inset, 0px)',
              bottom: 'var(--scrollbar-edge, 0px)',
            }),
        ...style,
      }}
      onMouseDown={(event) => {
        // Keep any focused field while Radix drags the thumb.
        event.preventDefault();
        onMouseDown?.(event);
      }}
      {...props}
    >
      <ScrollAreaPrimitive.ScrollAreaThumb
        data-slot="scroll-area-thumb"
        className="relative flex-1 rounded-full bg-muted-foreground/45 transition-colors group-hover:bg-muted-foreground/65 group-active:bg-muted-foreground/80"
      />
    </ScrollAreaPrimitive.ScrollAreaScrollbar>
  );
}

/**
 * A list, menu or panel that grows with its content and scrolls under Catch's overlay bar once
 * it reaches its `max-h-*`, or the room its flex parent leaves it. The viewport takes the
 * root's maximum height, so a box sized by its content needs no fixed height.
 */
function ScrollBox({
  className,
  viewportClassName,
  viewportRef,
  viewportProps,
  children,
  ...props
}: React.ComponentProps<typeof ScrollArea> & {
  viewportClassName?: string;
  viewportRef?: React.Ref<HTMLDivElement>;
  viewportProps?: Omit<React.ComponentProps<typeof ScrollAreaViewport>, 'className' | 'ref'>;
}) {
  return (
    <ScrollArea className={cn('flex flex-col', className)} {...props}>
      <ScrollAreaViewport
        ref={viewportRef}
        className={cn('h-auto max-h-[inherit] min-h-0 flex-1', viewportClassName)}
        {...viewportProps}
      >
        {children}
      </ScrollAreaViewport>
      <ScrollBar />
    </ScrollArea>
  );
}

export { ScrollArea, ScrollAreaViewport, ScrollBar, ScrollBox };
