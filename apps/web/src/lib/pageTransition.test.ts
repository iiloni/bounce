import { afterEach, describe, expect, it, vi } from 'vitest';
import { measurePageInset, pageTransition } from './pageTransition';

const at = (pathname: string) => ({ pathname });

function prefersReducedMotion(reduce: boolean) {
  window.matchMedia = vi.fn().mockReturnValue({ matches: reduce });
}

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('pageTransition', () => {
  it('leaves moving between the main pages to the pager', () => {
    prefersReducedMotion(false);
    expect(pageTransition(at('/'), at('/trackers'))).toBe(false);
    expect(pageTransition(at('/insights'), at('/'))).toBe(false);
  });

  it('cross-fades between the main pages with reduced motion, which the pager does not slide', () => {
    prefersReducedMotion(true);
    expect(pageTransition(at('/'), at('/insights'))).toEqual(['forward']);
    expect(pageTransition(at('/trackers'), at('/'))).toEqual(['back']);
  });

  it('slides settings in after the main pages, and its pages in their listed order', () => {
    prefersReducedMotion(false);
    expect(pageTransition(at('/'), at('/settings/account'))).toEqual(['forward']);
    expect(pageTransition(at('/settings/account/'), at('/insights'))).toEqual(['back']);
    expect(pageTransition(at('/settings/account'), at('/settings/admin/users'))).toEqual([
      'forward',
    ]);
  });

  it('changes in place for a first load, a redirect or the same page', () => {
    prefersReducedMotion(false);
    expect(pageTransition(undefined, at('/'))).toBe(false);
    expect(pageTransition(at('/'), at('/settings'))).toBe(false);
    expect(pageTransition(at('/settings/account'), at('/settings/account'))).toBe(false);
    expect(pageTransition(at('/login'), at('/'))).toBe(false);
  });
});

describe('measurePageInset', () => {
  it('clips the moving page where the rail ends, or nowhere without one', () => {
    measurePageInset();
    expect(document.documentElement.style.getPropertyValue('--page-inset')).toBe('0px');
    const rail = document.createElement('aside');
    rail.dataset.rail = '';
    rail.getBoundingClientRect = () => ({ right: 80.4 }) as DOMRect;
    document.body.append(rail);
    measurePageInset();
    expect(document.documentElement.style.getPropertyValue('--page-inset')).toBe('80px');
  });
});
