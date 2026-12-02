import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PushState } from '@/lib/push';
import { NotificationSettings } from './NotificationSettings';

const push = vi.hoisted(() => ({
  state: 'off' as PushState | null,
  enablePush: vi.fn(),
  disablePush: vi.fn(),
  sendTestPush: vi.fn(),
  refreshPushState: vi.fn(),
}));

const toast = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
vi.mock('@/lib/push', () => ({
  usePushState: () => push.state,
  refreshPushState: push.refreshPushState,
  enablePush: push.enablePush,
  disablePush: push.disablePush,
  sendTestPush: push.sendTestPush,
}));

beforeEach(() => {
  push.state = 'off';
  push.enablePush.mockReset().mockImplementation(async () => {
    push.state = 'on';
  });
  push.disablePush.mockReset().mockImplementation(async () => {
    push.state = 'off';
  });
  push.sendTestPush.mockReset().mockResolvedValue(undefined);
  push.refreshPushState.mockReset().mockResolvedValue(undefined);
  toast.mockReset();
  toast.error.mockReset();
});

describe('NotificationSettings', () => {
  it('turns notifications on for this device', async () => {
    render(<NotificationSettings />);
    const toggle = screen.getByRole('switch', { name: 'Notifications' });
    expect(toggle).not.toBeChecked();
    expect(screen.queryByRole('button', { name: 'Send' })).toBeNull();
    fireEvent.click(toggle);
    await waitFor(() => expect(toggle).toBeChecked());
    expect(push.enablePush).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Send' })).toBeInTheDocument();
  });

  it('sends a test and turns them off while they are on', async () => {
    push.state = 'on';
    render(<NotificationSettings />);
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(toast).toHaveBeenCalledWith('Test notification sent'));
    const toggle = screen.getByRole('switch', { name: 'Notifications' });
    fireEvent.click(toggle);
    await waitFor(() => expect(toggle).not.toBeChecked());
    expect(push.disablePush).toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Send' })).toBeNull();
  });

  it('says why a test or a change did not go through', async () => {
    push.state = 'on';
    push.sendTestPush.mockRejectedValue(new Error('The push service did not take it.'));
    render(<NotificationSettings />);
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('The test notification was not sent', {
        description: 'The push service did not take it.',
      }),
    );
    push.disablePush.mockRejectedValue(new Error('Offline'));
    fireEvent.click(screen.getByRole('switch', { name: 'Notifications' }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('Notifications could not be turned off', {
        description: 'Offline',
      }),
    );
    expect(push.refreshPushState).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['needs-install', /add Bounce to your Home Screen/],
    ['blocked', /Allow them in your browser's site settings/],
  ] as const)('explains what to do while %s, with no switch', (state, help) => {
    push.state = state;
    render(<NotificationSettings />);
    expect(screen.getByText(help)).toBeInTheDocument();
    expect(screen.queryByRole('switch')).toBeNull();
  });

  it('looks again when the page is back in view, as after allowing notifications', () => {
    push.state = 'blocked';
    const { unmount } = render(<NotificationSettings />);
    expect(push.refreshPushState).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange'));
    expect(push.refreshPushState).toHaveBeenCalledTimes(3);
    unmount();
    window.dispatchEvent(new Event('focus'));
    expect(push.refreshPushState).toHaveBeenCalledTimes(3);
  });

  it.each([null, 'unsupported'] as const)('shows nothing while %s', (state) => {
    push.state = state;
    const { container } = render(<NotificationSettings />);
    expect(container).toBeEmptyDOMElement();
  });
});
