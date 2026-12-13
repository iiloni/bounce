import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { makeTag } from '@/test/tags';
import { CARD_BADGES, TrackerTags } from './TrackerTags';

const tag = makeTag('tag', 'Kitchen', null, { color: 'teal' });

it('renders the primary first and shows a tag in both roles once', () => {
  render(
    <TrackerTags
      tags={[tag, makeTag('other', 'Weekly')]}
      primaryTagId={tag.id}
      secondaryTagIds={['other', tag.id, 'missing', 'other']}
      interactive={false}
    />,
    { wrapper: TooltipProvider },
  );
  const chips = screen.getByRole('region', { name: 'Tracker tags' });
  expect(chips.textContent).toBe('KitchenWeekly');
  expect(screen.getAllByText('Kitchen')).toHaveLength(1);
});

it('renders nothing when assigned rows have not synced or no tags were selected', () => {
  const { container } = render(
    <TrackerTags tags={[]} primaryTagId="missing" secondaryTagIds={[]} />,
  );
  expect(container).toBeEmptyDOMElement();
});

it('on a card, shows a few badges with a count of the rest, without a landmark of its own', () => {
  const tags = ['A', 'B', 'C', 'D', 'E'].map((name) => makeTag(name, name));
  const { container } = render(
    <TrackerTags tags={tags} primaryTagId="A" secondaryTagIds={['B', 'C', 'D', 'E']} card />,
    { wrapper: TooltipProvider },
  );
  expect(CARD_BADGES).toBe(3);
  expect(screen.queryByRole('region')).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
  expect(container.textContent).toBe('ABC+2');
  expect(screen.getByText('+2')).toHaveAccessibleDescription('D, E');
});

it('on a card that asks for it, shows a badge’s path on a tap', () => {
  const tags = [makeTag('home', 'Home'), makeTag('kitchen', 'Kitchen', 'home')];
  render(<TrackerTags tags={tags} primaryTagId="kitchen" secondaryTagIds={[]} card interactive />, {
    wrapper: TooltipProvider,
  });
  expect(screen.queryByRole('region')).toBeNull();
  expect(screen.getByRole('button', { name: 'Home / Kitchen' })).toHaveTextContent('Kitchen');
});

it('keeps the root’s color on a card’s flat badges', () => {
  const { container } = render(
    <TrackerTags tags={[tag]} primaryTagId={tag.id} secondaryTagIds={[]} card />,
    { wrapper: TooltipProvider },
  );
  const badge = container.querySelector('[data-color="teal"]');
  expect(badge).not.toBeNull();
  expect(badge!.className).toContain('[backdrop-filter:none]!');
});
