import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { PaneGeometryContext, paneReveal } from '@/lib/splitView';
import { Page } from './Page';

vi.mock('@/components/PageHeader/PageHeader', () => ({
  PageHeader: ({ title }: { title: string }) => <h1>{title}</h1>,
}));
vi.mock('@/components/SessionNotice/SessionNotice', () => ({
  SessionNotice: () => <p role="alert">Your session has ended.</p>,
}));

beforeEach(() => vi.clearAllMocks());

it('puts the title over why the server turns the page down, and the content', () => {
  render(
    <Page title="Insights">
      <p>The content</p>
    </Page>,
  );
  expect(screen.getByRole('heading', { name: 'Insights' })).toBeInTheDocument();
  expect(screen.getByRole('alert')).toHaveTextContent('Your session has ended.');
  expect(screen.getByText('The content')).toBeInTheDocument();
});

/** A finger pulling the page down from its top, far enough to close it. */
function pull(target: Element) {
  fireEvent.touchStart(target, { touches: [{ clientX: 100, clientY: 200 }] });
  fireEvent.touchMove(target, { touches: [{ clientX: 100, clientY: 240 }] });
  fireEvent.touchMove(target, { touches: [{ clientX: 100, clientY: 360 }] });
  fireEvent.touchEnd(target, { touches: [] });
}

it('leaves by a pull where it is given a way to', () => {
  const onPull = vi.fn();
  const { rerender } = render(
    <Page title="Appearance" onPull={onPull}>
      <p>The content</p>
      <input aria-label="A field" />
    </Page>,
  );
  pull(screen.getByRole('textbox', { name: 'A field' }));
  expect(onPull).not.toHaveBeenCalled();
  pull(screen.getByText('The content'));
  expect(onPull).toHaveBeenCalledOnce();

  // Without one, as on a desktop, it stays.
  onPull.mockClear();
  rerender(
    <Page title="Appearance">
      <p>The content</p>
    </Page>,
  );
  pull(screen.getByText('The content'));
  expect(onPull).not.toHaveBeenCalled();
});

it("glides to its place beside a tracker's pane with the pane, and is left alone at rest", () => {
  paneReveal.jump(0);
  const page = (shown: boolean, gallery = false) => (
    <PaneGeometryContext value={{ space: 1336, covered: 668, shown }}>
      <Page title="Pulse" gallery={gallery}>
        <p>The content</p>
      </Page>
    </PaneGeometryContext>
  );
  const view = render(page(false));
  const body = view.container.querySelector<HTMLElement>('[data-page-body]');
  if (!body) throw new Error('No page body');
  expect(body.style.translate).toBe('');

  // The column has narrowed; until the pane moves, the page is drawn as wide as it was.
  view.rerender(page(true));
  expect(body.style.width).toBe('1336px');
  act(() => paneReveal.set(0.5));
  expect(body.style.width).toBe('1002px');
  act(() => paneReveal.set(1));
  expect(body.style.width).toBe('');
  expect(body.style.translate).toBe('');

  // A gallery takes its new width at once, and what spans it follows the width it is drawn at.
  view.rerender(page(false, true));
  expect(body.style.width).toBe('');
  expect(body.style.getPropertyValue('--pane-glide-extra')).toBe('-668px');
  act(() => paneReveal.set(0));
  expect(body.style.getPropertyValue('--pane-glide-extra')).toBe('');
  view.unmount();
});
