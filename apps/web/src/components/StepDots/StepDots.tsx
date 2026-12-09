import { motion } from 'motion/react';
import { springs } from '@/lib/motion';
import { cn } from '@/lib/utils';

/**
 * How far through a few steps a form is: a dot each, the current one drawn long. Steps past the
 * last, such as the new tracker form's optional details, keep the last one long.
 */
export function StepDots({
  step,
  steps,
  className,
}: {
  step: number;
  steps: number;
  className?: string;
}) {
  return (
    <span aria-hidden data-step-dots="" className={cn('flex items-center gap-1.5', className)}>
      {Array.from({ length: steps }, (_, index) => (
        <motion.span
          // biome-ignore lint/suspicious/noArrayIndexKey: the steps are fixed.
          key={index}
          className="h-1.5 rounded-full bg-foreground"
          initial={false}
          animate={{
            width: index === Math.min(step, steps - 1) ? 18 : 6,
            opacity: index <= step ? 0.7 : 0.15,
          }}
          transition={springs.smooth}
        />
      ))}
    </span>
  );
}
