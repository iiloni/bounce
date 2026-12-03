import { render, screen, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import { RhythmChart } from './RhythmChart';

const days = ['Sunday', 'Monday', 'Tuesday'];

it('is an image named with its total, with every count in a table', () => {
  render(
    <RhythmChart
      label="Completions by day of week"
      counts={[2, 0, 5]}
      names={days}
      ticks={['Sun', 'Mon', 'Tue']}
      nameHeading="Day"
      countLabels
    />,
  );
  expect(screen.getByRole('img', { name: 'Completions by day of week: 7 in all' })).toBeVisible();
  const table = screen.getByRole('table', { name: 'Completions by day of week' });
  const rows = within(table).getAllByRole('row').slice(1);
  expect(rows.map((row) => row.textContent)).toEqual(['Sunday2', 'Monday0', 'Tuesday5']);
});

it('draws the tallest column to the full height, and an empty one as a stub', () => {
  const { container } = render(
    <RhythmChart
      label="Completions by time of day"
      counts={[4, 0, 2]}
      names={days}
      ticks={['A', null, null]}
      tickAlign="start"
      nameHeading="Hour"
    />,
  );
  const heights = [...container.querySelectorAll('g[data-column] rect:first-of-type')].map((rect) =>
    Number(rect.getAttribute('height')),
  );
  expect(heights).toEqual([112, 2, 56]);
  // Only the ticks that are given are drawn, and no counts.
  expect([...container.querySelectorAll('svg > text')].map((text) => text.textContent)).toEqual([
    'A',
  ]);
  expect(container.querySelectorAll('g text')).toHaveLength(0);
});
