import { act, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { paneReveal } from '@/lib/splitView';
import { DetailPane } from './DetailPane';

const pane = (openKey: string | null) => (
  <DetailPane openKey={openKey} width={500}>
    {(key, open) => <p>{`${key} ${open ? 'open' : 'closing'}`}</p>}
  </DetailPane>
);

afterEach(() => {
  act(() => paneReveal.jump(0));
});

it('shows nothing until something opens in it', () => {
  render(pane(null));
  expect(document.querySelector('[data-detail-pane]')).toBeNull();
});

it('sits beside the page, as wide as it is given', () => {
  render(pane('sheets'));
  const shown = document.querySelector<HTMLElement>('[data-detail-pane]');
  expect(shown?.style.width).toBe('500px');
  expect(screen.getByText('sheets open')).toBeInTheDocument();
});

it('keeps what it showed while it slides away, then lets it go', () => {
  const { rerender } = render(pane('sheets'));
  act(() => paneReveal.set(1));
  rerender(pane(null));
  act(() => paneReveal.set(0.5));
  expect(screen.getByText('sheets closing')).toBeInTheDocument();
  expect(document.querySelector('[data-detail-pane]')).toHaveAttribute('inert');
  act(() => paneReveal.set(0));
  expect(document.querySelector('[data-detail-pane]')).toBeNull();
});

it('opens again on the same thing while it is still sliding away', () => {
  const { rerender } = render(pane('sheets'));
  act(() => paneReveal.set(1));
  rerender(pane(null));
  act(() => paneReveal.set(0.5));
  rerender(pane('sheets'));
  expect(screen.getByText('sheets open')).toBeInTheDocument();
  expect(document.querySelector('[data-detail-pane]')).not.toHaveAttribute('inert');
});
