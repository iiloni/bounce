import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { closeDetail, paneReveal, showDetail } from '@/lib/splitView';
import { DetailPane } from './DetailPane';

const layout = { split: false, shown: false, listWidth: 0, detailWidth: 0 };

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
});
afterEach(() => {
  act(closeDetail);
  vi.unstubAllGlobals();
});

it('opens a detail in a sheet on a screen too small to split, until it is closed', async () => {
  render(<DetailPane layout={layout} />);
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  act(() => showDetail({ key: 'sheets', title: 'Bed sheets', content: <p>Every 14 days</p> }));
  expect(screen.getByRole('dialog', { name: 'Bed sheets' })).toHaveTextContent('Every 14 days');
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  await vi.waitFor(() => expect(screen.queryByText('Every 14 days')).not.toBeInTheDocument(), {
    timeout: 2000,
  });
});

it('sits beside the page where the screen splits, and Escape closes it', () => {
  render(<DetailPane layout={{ split: true, shown: true, listWidth: 500, detailWidth: 500 }} />);
  act(() => showDetail({ key: 'sheets', title: 'Bed sheets', content: <p>Every 14 days</p> }));
  expect(screen.getByRole('complementary', { name: 'Bed sheets' })).toBeInTheDocument();
  fireEvent.keyDown(screen.getByText('Every 14 days'), { key: 'Escape' });
  // Already out of sight here, as nothing slid it in: it goes at once.
  expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
});

it('takes focus when it opens again while it is still sliding away', () => {
  const split = { split: true, shown: true, listWidth: 500, detailWidth: 500 };
  render(<DetailPane layout={split} />);
  const sheets = { key: 'sheets', title: 'Bed sheets', content: <p>Every 14 days</p> };
  act(() => showDetail(sheets));
  act(() => paneReveal.set(1));
  const pane = screen.getByRole('complementary', { name: 'Bed sheets' });
  expect(pane.contains(document.activeElement)).toBe(true);
  act(closeDetail);
  act(() => paneReveal.set(0.5));
  (document.activeElement as HTMLElement).blur();
  act(() => showDetail(sheets));
  expect(screen.getByRole('complementary', { name: 'Bed sheets' })).toBe(pane);
  expect(pane.contains(document.activeElement)).toBe(true);
  act(() => paneReveal.set(0));
});
