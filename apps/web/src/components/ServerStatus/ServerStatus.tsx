import { useEffect, useState } from 'react';
import { api } from '@/lib/api';

type Status = 'checking' | 'connected' | 'unreachable';

const MESSAGES: Record<Status, string> = {
  checking: 'Checking the server…',
  connected: 'Connected to the server.',
  unreachable: 'The server could not be reached.',
};

export function ServerStatus() {
  const [status, setStatus] = useState<Status>('checking');

  useEffect(() => {
    if (status !== 'checking') return;
    const controller = new AbortController();
    api.health(controller.signal).then(
      () => setStatus('connected'),
      () => {
        if (!controller.signal.aborted) setStatus('unreachable');
      },
    );
    return () => controller.abort();
  }, [status]);

  return (
    <div className="flex flex-col items-center gap-4">
      <p role="status" className="text-muted-foreground">
        {MESSAGES[status]}
      </p>
      {status === 'unreachable' && (
        <button
          type="button"
          onClick={() => setStatus('checking')}
          className="min-h-11 rounded-md bg-primary px-5 font-medium text-primary-foreground text-sm"
        >
          Try again
        </button>
      )}
    </div>
  );
}
