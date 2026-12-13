import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { relativeTracker } from '@/test/trackers';
import { DriftList } from './DriftList';

const sheets = relativeTracker('Bed sheets', 14);
const filter = relativeTracker('Air filter', 30);
const plants = relativeTracker('Plants', 7);

it('lists each tracker’s average in words with its count, and opens its detail', () => {
  const onSelectTracker = vi.fn();
  render(
    <DriftList
      drift={[
        { trackerId: sheets.id, tracker: sheets, days: 3.24, count: 5 },
        { trackerId: plants.id, tracker: plants, days: 0, count: 1 },
        { trackerId: filter.id, tracker: filter, days: -1.5, count: 2 },
      ]}
      onSelectTracker={onSelectTracker}
    />,
  );
  const rows = screen.getAllByRole('button');
  expect(rows.map((row) => row.getAttribute('aria-label'))).toEqual([
    'Bed sheets: 3.2 days after due on average, from 5 completions',
    'Plants: On due date on average, from 1 completion',
    'Air filter: 1.5 days before due on average, from 2 completions',
  ]);
  expect(rows[0]).toHaveTextContent('3.2d after due');
  expect(rows[1]).toHaveTextContent('On due date');
  expect(rows[2]).toHaveTextContent('1.5d before due');

  fireEvent.click(screen.getByRole('button', { name: /^Air filter/ }));
  expect(onSelectTracker).toHaveBeenCalledWith(filter.id);
});

it('places early to the left of the due line and late to the right, on one scale', () => {
  const { container } = render(
    <DriftList
      drift={[
        { trackerId: sheets.id, tracker: sheets, days: 6, count: 2 },
        { trackerId: filter.id, tracker: filter, days: -3, count: 2 },
      ]}
      onSelectTracker={() => {}}
    />,
  );
  const dots = [...container.querySelectorAll('circle')].map((dot) => dot.getAttribute('cx'));
  expect(dots).toEqual(['95%', '27.5%']);
});
