import { act, fireEvent, render, screen } from '@testing-library/react';
import { DropdownMenu } from 'radix-ui';
import { afterEach, expect, it, vi } from 'vitest';
import { Hint } from './Hint';

const platform = vi.hoisted(() => vi.fn(() => 'web'));
vi.mock('@capacitor/core', () => ({ Capacitor: { getPlatform: platform } }));
afterEach(() => platform.mockReturnValue('web'));

it('shows on keyboard focus and leaves the name to the element', async () => {
  render(
    <Hint label="Search">
      <button type="button" aria-label="Search" />
    </Hint>,
  );
  const button = screen.getByRole('button', { name: 'Search' });
  act(() => button.focus());
  expect(await screen.findByRole('tooltip')).toHaveTextContent('Search');
  expect(button).not.toHaveAttribute('title');
  act(() => button.blur());
  expect(screen.queryByRole('tooltip')).toBeNull();
});

it('stays closed while disabled, keeping the element mounted', () => {
  const { rerender } = render(
    <Hint label="Projects" disabled>
      <button type="button">Projects</button>
    </Hint>,
  );
  const button = screen.getByRole('button');
  act(() => button.focus());
  expect(screen.queryByRole('tooltip')).toBeNull();
  rerender(
    <Hint label="Projects">
      <button type="button">Projects</button>
    </Hint>,
  );
  expect(screen.getByRole('button')).toBe(button);
  expect(button).toHaveFocus();
});

it('stays out of the way of a held pointer', () => {
  render(
    <Hint label="Admin">
      <span role="img" aria-label="Admin" />
    </Hint>,
  );
  const glyph = screen.getByRole('img');
  const held = new MouseEvent('pointermove', { bubbles: true, cancelable: true, buttons: 1 });
  fireEvent(glyph, held);
  expect(held.defaultPrevented).toBe(true);
  const free = new MouseEvent('pointermove', { bubbles: true, cancelable: true });
  fireEvent(glyph, free);
  expect(free.defaultPrevented).toBe(false);
});

it('can be the child of another trigger, such as a menu’s', async () => {
  render(
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <Hint label="Work">
          <button type="button" aria-label="Switch account" />
        </Hint>
      </DropdownMenu.Trigger>
    </DropdownMenu.Root>,
  );
  const button = screen.getByRole('button', { name: 'Switch account' });
  expect(button).toHaveAttribute('aria-haspopup', 'menu');
  act(() => button.focus());
  expect(await screen.findByRole('tooltip')).toHaveTextContent('Work');
});

it('is only the element in the Android app, where a tap focuses', () => {
  platform.mockReturnValue('android');
  render(
    <Hint label="Search">
      <button type="button" aria-label="Search" />
    </Hint>,
  );
  const button = screen.getByRole('button', { name: 'Search' });
  act(() => button.focus());
  expect(screen.queryByRole('tooltip')).toBeNull();
});
