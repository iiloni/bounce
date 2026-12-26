import { type BackupItem, type BackupOverview, DEFAULT_BACKUP_SCHEDULE } from '@bounce/shared';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { type ReactNode, useState } from 'react';
import { toast } from 'sonner';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { formatMoment } from '@/lib/admin';
import { serverBackups, useServerBackups } from '@/lib/serverBackups';
import { ServerBackups } from './ServerBackups';

vi.mock('@/lib/serverBackups', async (actual) => ({
  ...(await actual<typeof import('@/lib/serverBackups')>()),
  useServerBackups: vi.fn(),
  serverBackups: {
    create: vi.fn().mockResolvedValue({ started: true, startedAt: '2026-10-01T03:04:05.000Z' }),
    restore: vi.fn().mockResolvedValue({ started: true, startedAt: '2026-10-01T03:04:05.000Z' }),
    remove: vi.fn().mockResolvedValue({}),
    saveSchedule: vi.fn().mockResolvedValue({}),
  },
}));
vi.mock('@/components/ManagementSurface/ManagementSurface', () => ({
  ManagementSurface: ({
    open,
    title,
    children,
  }: {
    open: boolean;
    title: string;
    children: ReactNode;
  }) =>
    open && (
      <section role="dialog" aria-label={title}>
        {children}
      </section>
    ),
}));

const backup = (changes: Partial<BackupItem> = {}): BackupItem => ({
  name: 'bounce-backup-2026-10-01_03-04-05-manual.zip',
  kind: 'manual',
  createdAt: '2026-10-01T03:04:05.000Z',
  size: 2 * 1024 * 1024,
  appVersion: null,
  users: 2,
  trackers: 14,
  secretMatches: true,
  problem: null,
  ...changes,
});

const overview = (changes: Partial<BackupOverview> = {}): BackupOverview => ({
  backups: [],
  current: { users: 3, trackers: 20 },
  destination: { freeBytes: 1000000, sameDiskAsData: true, persistent: true },
  schedule: DEFAULT_BACKUP_SCHEDULE,
  running: null,
  lastBackup: null,
  lastRestore: null,
  ...changes,
});

function show(state: ReturnType<typeof useServerBackups>['state']) {
  const hook = { state, refresh: vi.fn().mockResolvedValue(undefined), expectRestore: vi.fn() };
  vi.mocked(useServerBackups).mockReturnValue(hook);
  const page = () => (
    <TooltipProvider>
      <ServerBackups onAccessDenied={vi.fn()} />
    </TooltipProvider>
  );
  const { rerender } = render(page());
  /** What the server answers next. */
  const answer = (next: typeof state) => {
    vi.mocked(useServerBackups).mockReturnValue({ ...hook, state: next });
    rerender(page());
  };
  return { ...hook, answer };
}

function Page({ overview }: { overview: BackupOverview }) {
  vi.mocked(useServerBackups).mockReturnValue({
    state: { status: 'ready', overview },
    refresh: vi.fn().mockResolvedValue(undefined),
    expectRestore: vi.fn(),
  });
  return (
    <TooltipProvider>
      <ServerBackups onAccessDenied={vi.fn()} />
    </TooltipProvider>
  );
}

async function choose(made: string, item: string) {
  fireEvent.keyDown(
    screen.getByRole('button', { name: `Manage the backup from ${formatMoment(made)}` }),
    { key: 'Enter' },
  );
  return screen.findByRole('menuitem', { name: item });
}

beforeEach(() => vi.clearAllMocks());

describe('server backups', () => {
  it('shows the storage warning and starts a backup', async () => {
    const { refresh } = show({ status: 'ready', overview: overview() });
    expect(screen.getByText(/keep copies off this server/)).toBeInTheDocument();
    expect(screen.getByText('No backups yet.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back up now' }));
    expect(serverBackups.create).toHaveBeenCalledWith();
    await vi.waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it('warns when backups would be lost with the container', () => {
    show({
      status: 'ready',
      overview: overview({
        destination: { freeBytes: 1, sameDiskAsData: true, persistent: false },
      }),
    });
    expect(screen.getByText(/mount a volume at \/data\/backups/)).toBeInTheDocument();
  });

  it('lists backups with what they hold, and restores one once confirmed', async () => {
    const item = backup();
    const { expectRestore } = show({ status: 'ready', overview: overview({ backups: [item] }) });
    expect(screen.getByText('Made by hand · 2.0 MB · 14 trackers')).toBeInTheDocument();

    fireEvent.click(await choose(item.createdAt, 'Restore'));
    const dialog = screen.getByRole('dialog', { name: 'Restore this backup?' });
    expect(dialog).toHaveTextContent(/This backup was made \d+ days ago/);
    expect(dialog).toHaveTextContent(
      'The 3 accounts and 20 trackers here now make way for the backup’s 2 accounts and 14 trackers.',
    );
    expect(serverBackups.restore).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Restore' }));
    await vi.waitFor(() => expect(expectRestore).toHaveBeenCalled());
    expect(serverBackups.restore).toHaveBeenCalledWith(item.name);
  });

  it('asks without the numbers of a server that does not say what it has', async () => {
    const item = backup();
    show({ status: 'ready', overview: overview({ backups: [item], current: undefined }) });
    fireEvent.click(await choose(item.createdAt, 'Restore'));
    const dialog = screen.getByRole('dialog', { name: 'Restore this backup?' });
    expect(dialog).toHaveTextContent('reminders and settings. What was added');
  });

  it('does not say how many trackers are in a file that it cannot read', () => {
    const problem = 'This file is not a zip archive.';
    const item = backup({ problem, users: 0, trackers: 0 });
    show({ status: 'ready', overview: overview({ backups: [item] }) });
    expect(screen.getByText('Made by hand · 2.0 MB')).toBeInTheDocument();
  });

  it('offers no restore of a backup this server cannot restore', async () => {
    const item = backup({
      problem: 'Made by a newer version of Bounce. Update Bounce to restore it.',
    });
    show({ status: 'ready', overview: overview({ backups: [item] }) });
    expect(screen.getByText(item.problem!)).toBeInTheDocument();
    expect(await choose(item.createdAt, 'Restore')).toHaveAttribute('data-disabled');
  });

  it('holds everything while a backup runs', () => {
    show({
      status: 'ready',
      overview: overview({
        backups: [backup()],
        running: { kind: 'backup', startedAt: '2026-10-01T03:04:05.000Z' },
      }),
    });
    expect(screen.getByRole('status')).toHaveTextContent('Backing up…');
    expect(screen.getByRole('button', { name: 'Back up now' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Add a backup file' })).toBeDisabled();
  });

  it('says the server is restoring', () => {
    show({ status: 'restoring' });
    expect(screen.getByRole('status')).toHaveTextContent(
      'Bounce is unavailable on every device until this finishes.',
    );
  });

  it('offers to try again when the server cannot be reached', () => {
    const { refresh } = show({ status: 'unavailable' });
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(refresh).toHaveBeenCalled();
  });

  it('turns the daily schedule on in this device’s time zone', async () => {
    show({ status: 'ready', overview: overview() });
    fireEvent.click(screen.getByRole('switch', { name: 'Back up every day' }));
    const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
    await vi.waitFor(() =>
      expect(serverBackups.saveSchedule).toHaveBeenCalledWith({
        ...DEFAULT_BACKUP_SCHEDULE,
        enabled: true,
        timeZone: zone,
      }),
    );
  });

  it('keeps the schedule’s time zone when only how many are kept changes', async () => {
    const schedule = { enabled: true, time: '03:00', timeZone: 'Pacific/Chatham', keep: 7 };
    show({ status: 'ready', overview: overview({ schedule }) });
    const keep = screen.getByRole('spinbutton', { name: 'Backups to keep' });
    fireEvent.change(keep, { target: { value: '9' } });
    fireEvent.blur(keep);
    await vi.waitFor(() =>
      expect(serverBackups.saveSchedule).toHaveBeenCalledWith({ ...schedule, keep: 9 }),
    );
  });

  it('keeps the time and its zone when the field is only passed through', async () => {
    const schedule = { enabled: true, time: '03:00', timeZone: 'Pacific/Chatham', keep: 7 };
    show({ status: 'ready', overview: overview({ schedule }) });
    fireEvent.focus(screen.getByLabelText('Backup time'));
    fireEvent.blur(screen.getByLabelText('Backup time'));
    expect(serverBackups.saveSchedule).not.toHaveBeenCalled();
  });

  it('keeps a change that is being saved when the server answers from before it', async () => {
    const schedule = { enabled: true, time: '03:00', timeZone: 'Pacific/Chatham', keep: 7 };
    let saved = () => {};
    vi.mocked(serverBackups.saveSchedule).mockReturnValueOnce(
      new Promise((resolve) => {
        saved = () => resolve({ ok: true } as never);
      }),
    );
    const { answer } = show({ status: 'ready', overview: overview({ schedule }) });
    const time = screen.getByLabelText('Backup time');
    fireEvent.change(time, { target: { value: '04:00' } });
    fireEvent.blur(time);
    await waitFor(() => expect(serverBackups.saveSchedule).toHaveBeenCalledTimes(1));
    answer({ status: 'ready', overview: overview({ schedule: { ...schedule } }) });
    const keep = screen.getByLabelText('Backups to keep');
    fireEvent.change(keep, { target: { value: '9' } });
    fireEvent.blur(keep);
    // The second waits for the first, and has its change too.
    expect(serverBackups.saveSchedule).toHaveBeenCalledTimes(1);
    saved();
    await waitFor(() =>
      expect(serverBackups.saveSchedule).toHaveBeenLastCalledWith(
        expect.objectContaining({ time: '04:00', keep: 9 }),
      ),
    );
  });

  it('keeps what is being typed when a save before it is done', async () => {
    const schedule = { enabled: false, time: '03:00', timeZone: 'UTC', keep: 7 };
    // As the hook has it: its answer is on its way to the page when `refresh` is done.
    vi.mocked(useServerBackups).mockImplementation(() => {
      const [state, setState] = useState(overview({ schedule }));
      return {
        state: { status: 'ready', overview: state },
        refresh: async () => setState(overview({ schedule: { ...schedule, enabled: true } })),
        expectRestore: vi.fn(),
      };
    });
    render(
      <TooltipProvider>
        <ServerBackups onAccessDenied={vi.fn()} />
      </TooltipProvider>,
    );
    fireEvent.click(screen.getByRole('switch', { name: 'Back up every day' }));
    const keep = screen.getByLabelText('Backups to keep');
    fireEvent.change(keep, { target: { value: '9' } });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(keep).toBeInTheDocument();
    expect(keep).toHaveValue(9);
  });

  it('warns when a restore could not schedule the reminders again', () => {
    const warned = vi.spyOn(toast, 'warning');
    const { rerender } = render(<Page overview={overview()} />);
    const lastRestore = {
      finishedAt: '2026-10-01T03:04:05.000Z',
      name: backup().name,
      error: null,
      warning: 'Reminders could not be scheduled again.',
      safetyBackup: null,
    };
    rerender(<Page overview={overview({ lastRestore })} />);
    expect(warned).toHaveBeenCalledWith('Server restored', { description: lastRestore.warning });
  });
});
