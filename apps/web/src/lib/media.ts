import {
  type RefObject,
  useCallback,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
} from 'react';

export function useMedia(query: string) {
  const subscribe = useCallback(
    (listener: () => void) => {
      const media = window.matchMedia(query);
      media.addEventListener('change', listener);
      return () => media.removeEventListener('change', listener);
    },
    [query],
  );
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches);
}

/**
 * The one desktop breakpoint, in Tailwind's terms (`md` is `width >= 48rem`), so script and
 * styles agree at any font size and at fractional widths. A phone is anything narrower.
 */
export const DESKTOP_QUERY = '(width >= 48rem)';

export function useDesktop() {
  return useMedia(DESKTOP_QUERY);
}

/**
 * An element's width as it changes, in CSS pixels, padding included; 0 until it is measured.
 */
export function useElementWidth(element: RefObject<HTMLElement | null>) {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const target = element.current;
    if (!target || typeof ResizeObserver === 'undefined') return;
    setWidth(target.getBoundingClientRect().width);
    const observer = new ResizeObserver(() => setWidth(target.getBoundingClientRect().width));
    observer.observe(target);
    return () => observer.disconnect();
  }, [element]);
  return width;
}
