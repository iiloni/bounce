import { X } from 'lucide-react';
import {
  AnimatePresence,
  motion,
  useMotionValueEvent,
  useReducedMotion,
  useTransform,
} from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { IconButton } from '@/components/IconButton/IconButton';
import { useBackHandler } from '@/lib/backButton';
import { springs } from '@/lib/motion';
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
 * layout), and over the page where it cannot. The page stays usable beside the pane. Back,
 * Escape and the close button close it. Nothing opens one yet; tracker detail will.
 */
export function DetailPane({ layout }: { layout: DetailLayout }) {
  const detail = detailPane.use();
  const open = detail !== null;
  useBackHandler(open, closeDetail);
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
      <Surface detail={current} />
    </motion.aside>
  );
}

/** Over the page, on a screen too small to split. */
function CoveringPane({ detail }: { detail: Detail | null }) {
  const reduced = useReducedMotion();
  const opener = useRef<Element | null>(null);
  useEffect(() => {
    if (detail) opener.current ??= document.activeElement;
    else if (opener.current instanceof HTMLElement) {
      opener.current.focus();
      opener.current = null;
    }
  }, [detail]);
  return (
    <AnimatePresence>
      {detail && (
        <motion.div
          key="detail"
          role="dialog"
          aria-modal
          aria-label={detail.title}
          className="fixed inset-0 z-50 flex flex-col bg-background pt-[var(--safe-top)] pr-[var(--safe-right)] pb-[var(--safe-bottom)] pl-[var(--safe-left)]"
          initial={reduced ? { opacity: 0 } : { x: '100%' }}
          animate={reduced ? { opacity: 1 } : { x: 0 }}
          exit={reduced ? { opacity: 0 } : { x: '100%' }}
          transition={reduced ? { duration: 0.15 } : springs.pane}
        >
          <Surface detail={detail} />
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function Surface({ detail }: { detail: Detail }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
  }, []);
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
