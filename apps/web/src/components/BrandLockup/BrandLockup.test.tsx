import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { BrandLockup } from './BrandLockup';

it.each([
  ['stable', 'Bounce'],
  ['preview', 'Bounce Preview'],
  ['dev', 'Bounce Dev'],
] as const)('names the %s channel', (channel, name) => {
  render(<BrandLockup channel={channel} />);
  expect(screen.getByText(name)).toBeInTheDocument();
});
