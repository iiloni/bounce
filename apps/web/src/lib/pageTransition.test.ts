import { afterEach, describe, expect, it, vi } from 'vitest';
import { pageTransition } from './pageTransition';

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

  it('slides a tracker’s form in from any main page, and back out', () => {
    prefersReducedMotion(false);
    expect(pageTransition(at('/insights'), at('/trackers/new'))).toEqual(['forward']);
    expect(pageTransition(at('/trackers/new'), at('/'))).toEqual(['back']);
    expect(pageTransition(at('/'), at('/trackers/0193-a/edit'))).toEqual(['forward']);
    expect(pageTransition(at('/trackers/0193-a/edit'), at('/trackers'))).toEqual(['back']);
  });

  it('changes in place for a first load, a redirect or the same page', () => {
    prefersReducedMotion(false);
    expect(pageTransition(undefined, at('/'))).toBe(false);
    expect(pageTransition(at('/'), at('/settings'))).toBe(false);
    expect(pageTransition(at('/settings/account'), at('/settings/account'))).toBe(false);
    expect(pageTransition(at('/login'), at('/'))).toBe(false);
  });
});
