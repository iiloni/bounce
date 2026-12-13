import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { HomeFreshness } from './HomeFreshness';

it('shows Home Freshness as a whole percentage, named', () => {
  render(<HomeFreshness value={72.6} />);
  const region = screen.getByRole('region', { name: 'Home Freshness' });
  expect(region).toHaveTextContent('73%');
});
