import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const settings = vi.hoisted(() => ({
  showHomeFreshness: true,
  sound: true,
  setShowHomeFreshness: vi.fn(),
  setSound: vi.fn(),
  playSound: vi.fn(),
}));
vi.mock('@/lib/userSettings', () => ({
  useUserSettings: () => ({ showHomeFreshness: settings.showHomeFreshness, sound: settings.sound }),
  setShowHomeFreshness: settings.setShowHomeFreshness,
  setSound: settings.setSound,
}));
vi.mock('@/lib/sound', () => ({ playSound: settings.playSound }));

import { CLOCK_KEY } from '@/lib/clock';
import { THEME_KEY } from '@/lib/theme';
import { AppearanceSettings } from './AppearanceSettings';

beforeEach(() => {
  localStorage.clear();
  settings.showHomeFreshness = true;
  settings.sound = true;
  settings.setShowHomeFreshness.mockReset();
  settings.setSound.mockReset();
  settings.playSound.mockReset();
});
afterEach(() => vi.unstubAllEnvs());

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

it('shows Sound as the account has it, and turns it off without a sound', () => {
  render(<AppearanceSettings />);
  const toggle = screen.getByRole('switch', { name: 'Sound' });
  expect(toggle).toBeChecked();
  fireEvent.click(toggle);
  expect(settings.setSound).toHaveBeenCalledExactlyOnceWith(false);
  expect(settings.playSound).not.toHaveBeenCalled();
  expect(settings.setShowHomeFreshness).not.toHaveBeenCalled();
});

it('turns Sound back on, and plays it once', () => {
  settings.sound = false;
  render(<AppearanceSettings />);
  const toggle = screen.getByRole('switch', { name: 'Sound' });
  expect(toggle).not.toBeChecked();
  fireEvent.click(toggle);
  expect(settings.setSound).toHaveBeenCalledExactlyOnceWith(true);
  expect(settings.playSound).toHaveBeenCalledExactlyOnceWith('bounce', true);
});

it('offers the app icon on dev and preview builds, and not on stable', () => {
  vi.stubEnv('BOUNCE_CHANNEL', 'preview');
  const { unmount } = render(<AppearanceSettings />);
  expect(screen.getByRole('region', { name: 'App icon' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Preview' })).toHaveAttribute('aria-pressed', 'true');
  unmount();
  vi.stubEnv('BOUNCE_CHANNEL', 'stable');
  render(<AppearanceSettings />);
  expect(screen.queryByRole('region', { name: 'App icon' })).toBeNull();
});

it('writes times as the device’s chosen time format', () => {
  render(<AppearanceSettings />);
  expect(screen.getByRole('button', { name: 'Automatic' })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(screen.getByRole('button', { name: '24 hour' }));
  expect(screen.getByRole('button', { name: '24 hour' })).toHaveAttribute('aria-pressed', 'true');
  expect(JSON.parse(localStorage.getItem(CLOCK_KEY) ?? '')).toBe('24');
});
