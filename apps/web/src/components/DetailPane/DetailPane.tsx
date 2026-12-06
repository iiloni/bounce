import { motion, useMotionValueEvent, useTransform } from 'motion/react';
import { type ReactNode, useEffect, useState } from 'react';
import { GUTTER, paneReveal } from '@/lib/splitView';

/**
 * The pane beside the page where the screen splits (Catch's list-detail layout,
 * `lib/splitView.ts`): it slides in from the right as `paneReveal` grows, and keeps what it
 * showed while it slides away. The page stays usable beside it. What it shows is the open
 * tracker's view (`TrackerDetailHost`), drawn by `children` for the key it holds and whether that
 * one is still open.
 */
export function DetailPane({
  openKey,
  width,
  children,
}: {
  openKey: string | null;
  width: number;
  children: (key: string, open: boolean) => ReactNode;
}) {
  const [shown, setShown] = useState(openKey);
  const [visible, setVisible] = useState(() => paneReveal.get() > 0);
  const x = useTransform(paneReveal, (reveal) => (1 - reveal) * width);
  useEffect(() => {
    if (openKey) setShown(openKey);
  }, [openKey]);
  useMotionValueEvent(paneReveal, 'change', (reveal) => {
    setVisible(reveal > 0);
    if (reveal === 0) setShown((previous) => (openKey ? previous : null));
  });
  const current = openKey ?? shown;
  if (!current || (!openKey && !visible)) return null;
  return (
    <motion.div
      data-detail-pane=""
      className="fixed top-0 right-0 bottom-0 z-30 flex flex-col pt-[calc(var(--safe-top)+0.75rem)] pr-[max(0.75rem,var(--safe-right))] pb-[calc(var(--safe-bottom)+0.75rem)]"
      style={{ width, paddingLeft: GUTTER / 2, x }}
      inert={!openKey}
    >
      <div className="relative isolate min-h-0 flex-1 overflow-hidden rounded-[28px] border border-border/70 bg-background shadow-[0_10px_30px_-12px_var(--glass-shadow)]">
        {children(current, openKey === current)}
      </div>
    </motion.div>
  );
}
