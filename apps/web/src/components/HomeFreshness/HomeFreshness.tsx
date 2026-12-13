import { animate, motion, useMotionValue, useReducedMotion, useTransform } from 'motion/react';
import { useEffect } from 'react';
import { springs } from '@/lib/motion';

/**
 * Home Freshness %, calm: a number and its name, no score, ring or praise. A completion moves the
 * number to its new value on the shared spring, so the freshness gained can be seen arriving.
 */
export function HomeFreshness({ value }: { value: number }) {
  const percent = Math.round(value);
  const reducedMotion = useReducedMotion();
  const shown = useMotionValue(percent);
  const text = useTransform(shown, (current) => `${Math.round(current)}%`);

  useEffect(() => {
    if (reducedMotion) {
      shown.set(percent);
      return;
    }
    const animation = animate(shown, percent, springs.smooth);
    return () => animation.stop();
  }, [percent, reducedMotion, shown]);

  return (
    <section aria-labelledby="home-freshness" className="flex flex-col gap-0.5 px-1">
      <p className="font-display font-semibold text-4xl tabular-nums tracking-[-0.02em]">
        {/* Screen readers hear where it lands, not every step on the way. */}
        <motion.span aria-hidden>{text}</motion.span>
        <span className="sr-only">{percent}%</span>
      </p>
      <h2 id="home-freshness" className="text-muted-foreground text-sm">
        Home Freshness
      </h2>
    </section>
  );
}
