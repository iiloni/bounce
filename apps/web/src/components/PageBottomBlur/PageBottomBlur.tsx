import { motion, useTransform } from 'motion/react';
import { useEffect, useState } from 'react';
import { dockScrollProgress } from '@/lib/dockScroll';
import { useSettingsSwipeY } from '@/lib/settingsSwipe';

/**
 * Fades the page into the phone's dock only while there is more content below the viewport.
 * It slides away with the dock, so a hidden dock leaves no band of blur behind. Catch's.
 */
export function PageBottomBlur() {
  const [hasMoreBelow, setHasMoreBelow] = useState(false);
  // It rides a pull that closes the page, with the dock (`Page`'s `onPull`).
  const swipeY = useSettingsSwipeY();
  const y = useTransform(() => {
    const progress = dockScrollProgress.get();
    return progress === 0
      ? swipeY.get()
      : `calc(${swipeY.get()}px + ${progress} * (var(--dock-height) + var(--safe-bottom) + 3rem))`;
  });

  useEffect(() => {
    let frame = 0;
    const update = () => {
      const page = document.scrollingElement;
      setHasMoreBelow(Boolean(page && page.scrollTop + page.clientHeight < page.scrollHeight - 1));
    };
    const scheduleUpdate = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(update);
    };

    update();
    window.addEventListener('scroll', scheduleUpdate, { passive: true });
    window.addEventListener('resize', scheduleUpdate);
    const observer = new ResizeObserver(scheduleUpdate);
    observer.observe(document.body);

    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', scheduleUpdate);
      window.removeEventListener('resize', scheduleUpdate);
      observer.disconnect();
    };
  }, []);

  return (
    <motion.div
      data-page-bottom-blur
      aria-hidden
      className="page-bottom-blur pointer-events-none fixed right-0 bottom-[var(--keyboard)] left-0 z-30 h-[calc(var(--dock-height)+var(--safe-bottom)+3rem)] transition-opacity duration-200"
      style={{ opacity: hasMoreBelow ? 1 : 0, y }}
    />
  );
}
