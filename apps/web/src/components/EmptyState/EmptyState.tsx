import type { LucideIcon } from 'lucide-react';
import { motion } from 'motion/react';
import type { ReactNode } from 'react';
import { curves } from '@/lib/motion';

/** A calm stand-in for a page with nothing to show yet: an icon, a title and a line. Catch's. */
export function EmptyState({
  icon: Icon,
  title,
  children,
}: {
  icon: LucideIcon;
  title: string;
  children?: ReactNode;
}) {
  return (
    <motion.div
      // The content entry's settle (ADR 0013 in Throw), which reduced motion turns into a fade.
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={curves.enter}
      className="pane-glide-width flex flex-col items-center gap-3 px-6 pt-16 text-center"
    >
      <span className="flex size-16 items-center justify-center rounded-3xl bg-foreground/[0.06] text-muted-foreground">
        <Icon className="size-7" aria-hidden />
      </span>
      <h2 className="font-display font-semibold text-xl tracking-[-0.01em]">{title}</h2>
      {children && <p className="max-w-xs text-muted-foreground text-sm">{children}</p>}
    </motion.div>
  );
}
