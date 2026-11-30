import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { AccountAvatar, accountHue, accountLabel, initials } from './AccountAvatar';

it.each([
  ['Ada Lovelace King', 'ada@example.com', 'AL'],
  ['  ada ', 'ada@example.com', 'A'],
  ['', 'grace@example.com', 'G'],
])('abbreviates the name %j', (name, email, expected) => {
  expect(initials(name, email)).toBe(expected);
});

it('keeps a hue with an account, and names one without a name by its email', () => {
  expect(accountHue('one')).toBe(accountHue('one'));
  expect(accountHue('one')).not.toBe(accountHue('two'));
  expect(accountLabel({ user: { id: 'one', name: '', email: 'one@example.com' } })).toBe(
    'one@example.com',
  );
});

it('is hidden from assistive technology, which hears the name beside it', () => {
  render(<AccountAvatar id="one" name="Ada" email="ada@example.com" />);
  expect(screen.getByText('A')).toHaveAttribute('aria-hidden', 'true');
});
