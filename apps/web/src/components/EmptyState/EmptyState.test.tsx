import { render, screen } from '@testing-library/react';
import { Sparkles } from 'lucide-react';
import { expect, it } from 'vitest';
import { EmptyState } from './EmptyState';

it('names what is missing and says why', () => {
  render(
    <EmptyState icon={Sparkles} title="Nothing yet">
      It comes later.
    </EmptyState>,
  );
  expect(screen.getByRole('heading', { name: 'Nothing yet' })).toBeInTheDocument();
  expect(screen.getByText('It comes later.')).toBeInTheDocument();
});
