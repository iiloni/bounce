import { act, render, renderHook, waitFor } from '@testing-library/react';
import { motionValue } from 'motion/react';
import { afterEach, describe, expect, it } from 'vitest';
import { PageTopBlur, pageTopBlur, usePageTopBlur } from './PageTopBlur';

afterEach(() => pageTopBlur.set(null));

describe('PageTopBlur', () => {
  it('spans the viewport rather than the page column', () => {
    const { container } = render(<PageTopBlur />);
    const blur = container.querySelector('[data-page-top-blur]');
    expect(blur).toHaveClass('page-top-blur', 'fixed', 'inset-x-0', 'top-0', 'z-30');
    expect(blur?.closest('[data-page-column-layer]')).toBeNull();
  });

  it('comes in once the page on screen has scrolled its title away', async () => {
    const { container } = render(<PageTopBlur />);
    const blur = container.querySelector<HTMLElement>('[data-page-top-blur]');
    expect(blur?.style.opacity).toBe('0');
    act(() => pageTopBlur.set({ collapsed: true }));
    await waitFor(() => expect(blur?.style.opacity).toBe('1'));
    act(() => pageTopBlur.set(null));
    await waitFor(() => expect(blur?.style.opacity).toBe('0'));
  });
});

describe('usePageTopBlur', () => {
  it('lets only the page on screen drive the blur, and gives it up as it leaves', () => {
    const offsetY = motionValue(0);
    const active = renderHook(({ collapsed }) => usePageTopBlur(true, collapsed, offsetY), {
      initialProps: { collapsed: false },
    });
    expect(pageTopBlur.get()).toEqual({ collapsed: false, offsetY });
    const incoming = renderHook(() => usePageTopBlur(false, true, undefined));
    expect(pageTopBlur.get()).toEqual({ collapsed: false, offsetY });
    active.rerender({ collapsed: true });
    expect(pageTopBlur.get()).toEqual({ collapsed: true, offsetY });
    incoming.unmount();
    expect(pageTopBlur.get()?.collapsed).toBe(true);
    active.unmount();
    expect(pageTopBlur.get()).toBeNull();
  });

  it('keeps what the next page set when the last one leaves after it', () => {
    const leaving = renderHook(() => usePageTopBlur(true, true, undefined));
    renderHook(() => usePageTopBlur(true, false, undefined));
    leaving.unmount();
    expect(pageTopBlur.get()).toEqual({ collapsed: false, offsetY: undefined });
  });
});
