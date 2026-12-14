import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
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
