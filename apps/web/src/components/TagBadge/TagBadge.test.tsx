import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { makeTag } from '@/test/tags';
import { TagBadge } from './TagBadge';

const root = makeTag('root', 'Home', null, { color: 'blue' });
const leaf = makeTag('leaf', 'Kitchen', root.id);

it('colors the leaf badge and lets touch reveal its full hierarchy without bubbling', async () => {
  const onCardClick = vi.fn();
  render(<TagBadge tag={leaf} tags={[root, leaf]} />, { wrapper: TooltipProvider });
  const badge = screen.getByRole('button', { name: 'Home / Kitchen' });
  expect(badge).toHaveAttribute('data-color', 'blue');
  // The glass takes the root's tint (see `glass-badge` in styles.css).
  expect(badge.className).toContain('[--badge-glass:');
  expect(badge).toHaveTextContent('Kitchen');
  document.body.addEventListener('click', onCardClick);
  fireEvent.click(badge);
  document.body.removeEventListener('click', onCardClick);
  expect(await screen.findByRole('tooltip')).toHaveTextContent('Home / Kitchen');
  expect(onCardClick).not.toHaveBeenCalled();
  fireEvent.click(badge);
  expect(screen.queryByRole('tooltip')).toBeNull();
});

it('keeps removal inside the badge as a separate action from revealing its hierarchy', async () => {
  const onRemove = vi.fn();
  render(<TagBadge tag={root} tags={[root]} onRemove={onRemove} />, {
    wrapper: TooltipProvider,
  });
  const label = screen.getByRole('button', { name: /^Home$/ });
  const remove = screen.getByRole('button', { name: 'Remove Home' });
  expect(label.closest('.glass-badge')).toBe(remove.closest('.glass-badge'));
  expect(remove.closest('button button')).toBeNull();
  fireEvent.click(label);
  expect(await screen.findByRole('tooltip')).toHaveTextContent('Home');
  expect(onRemove).not.toHaveBeenCalled();
  fireEvent.click(remove);
  expect(onRemove).toHaveBeenCalledOnce();
});

it('draws a flat badge that is not a control where asked', () => {
  render(<TagBadge tag={root} tags={[root]} interactive={false} flat />, {
    wrapper: TooltipProvider,
  });
  expect(screen.queryByRole('button')).toBeNull();
  const badge = screen.getByText('Home').closest('.glass-badge')!;
  expect(badge).not.toHaveAttribute('title');
  expect(badge).toHaveAttribute('data-color', 'blue');
  expect(badge.className).toContain('[backdrop-filter:none]!');
});

it('leaves an uncolored branch untinted, and marks the primary', () => {
  const plain = makeTag('plain', 'Errands');
  render(<TagBadge tag={plain} tags={[plain]} interactive={false} primary />, {
    wrapper: TooltipProvider,
  });
  const badge = screen.getByText('Errands').closest('.glass-badge')!;
  expect(badge).not.toHaveAttribute('data-color');
  expect(badge.className).not.toContain('[--badge-glass:');
  expect(badge.className).toContain('font-semibold');
});
