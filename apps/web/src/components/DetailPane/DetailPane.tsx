import { X } from 'lucide-react';
import { motion, useMotionValueEvent, useTransform } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { BottomSheet } from '@/components/BottomSheet/BottomSheet';
import { IconButton } from '@/components/IconButton/IconButton';
import { useBackHandler } from '@/lib/backButton';
import {
  closeDetail,
  type Detail,
  type DetailLayout,
  detailPane,
  GUTTER,
  paneReveal,
} from '@/lib/splitView';

/**
 * Where a detail opens: a pane beside the page where the screen can split (Catch's list-detail
 * layout), and in a sheet over the page where it cannot. The page stays usable beside the
 * pane. Back, Escape and the close button close it. Tracker detail opens one
 * (`openTrackerDetail`).
 */
export function DetailPane({ layout }: { layout: DetailLayout }) {
  const detail = detailPane.use();
  // The sheet has its own.
  useBackHandler(layout.split && detail !== null, closeDetail);
  return layout.split ? (
    <SplitPane detail={detail} width={layout.detailWidth} />
  ) : (
    <CoveringPane detail={detail} />
  );
}

/** The pane beside the page. It keeps what it showed while it slides away. */
function SplitPane({ detail, width }: { detail: Detail | null; width: number }) {
  const [shown, setShown] = useState(detail);
  const [visible, setVisible] = useState(() => paneReveal.get() > 0);
  const x = useTransform(paneReveal, (reveal) => (1 - reveal) * width);
  useEffect(() => {
    if (detail) setShown(detail);
  }, [detail]);
  useMotionValueEvent(paneReveal, 'change', (reveal) => {
    setVisible(reveal > 0);
    if (reveal === 0 && !detailPane.get()) setShown(null);
  });
  const current = detail ?? shown;
  if (!current || (!detail && !visible)) return null;
  return (
    <motion.aside
      aria-label={current.title}
      data-detail-pane=""
      className="fixed top-0 right-0 bottom-0 z-30 flex flex-col pt-[calc(var(--safe-top)+0.75rem)] pr-[max(0.75rem,var(--safe-right))] pb-[calc(var(--safe-bottom)+0.75rem)]"
      style={{ width, paddingLeft: GUTTER / 2, x }}
      inert={!detail}
    >
      <Surface detail={current} open={detail !== null} />
    </motion.aside>
  );
}

/** In a sheet over the page, on a screen too small to split. */
function CoveringPane({ detail }: { detail: Detail | null }) {
  return (
    <BottomSheet
      open={detail !== null}
      title={detail?.title ?? ''}
      onOpenChange={(open) => {
        if (!open) closeDetail();
      }}
    >
      {detail?.content}
    </BottomSheet>
  );
}

function Surface({ detail, open }: { detail: Detail; open: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  // On opening, also when it opens again before it had finished sliding away and is the same one.
  useEffect(() => {
    if (open) ref.current?.focus({ preventScroll: true });
  }, [open]);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Escape closes the pane from anywhere in it.
    <div
      ref={ref}
      tabIndex={-1}
      className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[28px] bg-card outline-none md:border"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        closeDetail();
      }}
    >
      <div className="flex items-center gap-2 py-2 pr-2 pl-5">
        <h2 className="min-w-0 flex-1 truncate font-display font-semibold text-xl tracking-[-0.01em]">
          {detail.title}
        </h2>
        <IconButton label="Close" className="size-11" onClick={closeDetail}>
          <X className="size-5" aria-hidden />
        </IconButton>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5">{detail.content}</div>
    </div>
  );
}
