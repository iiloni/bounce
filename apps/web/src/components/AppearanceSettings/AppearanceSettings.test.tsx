import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

const settings = vi.hoisted(() => ({
  showHomeFreshness: true,
  setShowHomeFreshness: vi.fn(),
}));
vi.mock('@/lib/userSettings', () => ({
  useUserSettings: () => ({ showHomeFreshness: settings.showHomeFreshness }),
  setShowHomeFreshness: settings.setShowHomeFreshness,
}));

import { THEME_KEY } from '@/lib/theme';
import { AppearanceSettings } from './AppearanceSettings';

beforeEach(() => {
  localStorage.clear();
  settings.showHomeFreshness = true;
  settings.setShowHomeFreshness.mockReset();
});

it('keeps the theme on this device', () => {
  render(<AppearanceSettings />);
  expect(screen.getByRole('button', { name: 'System' })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(screen.getByRole('button', { name: 'Dark' }));
  expect(localStorage.getItem(THEME_KEY)).toBe('"dark"');
  expect(screen.getByRole('button', { name: 'Dark' })).toHaveAttribute('aria-pressed', 'true');
  expect(settings.setShowHomeFreshness).not.toHaveBeenCalled();
});

it('shows Home Freshness % as the account has it, and turns it off', () => {
  render(<AppearanceSettings />);
  const toggle = screen.getByRole('switch', { name: 'Show Home Freshness %' });
  expect(toggle).toBeChecked();
  fireEvent.click(toggle);
  expect(settings.setShowHomeFreshness).toHaveBeenCalledExactlyOnceWith(false);
});

it('turns it back on', () => {
  settings.showHomeFreshness = false;
  render(<AppearanceSettings />);
  const toggle = screen.getByRole('switch', { name: 'Show Home Freshness %' });
  expect(toggle).not.toBeChecked();
  fireEvent.click(toggle);
  expect(settings.setShowHomeFreshness).toHaveBeenCalledExactlyOnceWith(true);
});
