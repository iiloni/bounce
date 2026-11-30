import type { Home } from '@bounce/shared';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { getSignedInUser } from '@/lib/auth';

type Load = { status: 'loading' | 'error' } | { status: 'ready'; home: Home };

/** A stand-in for the home page: who is signed in, and the zone their home keeps days in. */
export function HomeSummary() {
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [user] = useState(getSignedInUser);

  // biome-ignore lint/correctness/useExhaustiveDependencies: trying again is another attempt.
  useEffect(() => {
    const controller = new AbortController();
    setLoad({ status: 'loading' });
    api
      .home(controller.signal)
      .then((home) => {
        if (!controller.signal.aborted) setLoad({ status: 'ready', home });
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoad({ status: 'error' });
      });
    return () => controller.abort();
  }, [attempt]);

  return (
    <div className="flex flex-col gap-2 px-1">
      <h1 className="font-bold font-display text-3xl tracking-tight">Home</h1>
      {user && (
        <p className="break-words text-muted-foreground">Signed in as {user.name || user.email}</p>
      )}
      {load.status === 'loading' && (
        <p role="status" className="text-muted-foreground">
          Loading your home…
        </p>
      )}
      {load.status === 'ready' && (
        <p className="text-muted-foreground">Time zone: {load.home.timeZone}</p>
      )}
      {load.status === 'error' && (
        <div className="flex flex-col items-start gap-3">
          <p role="alert" className="text-destructive">
            Could not load your home.
          </p>
          <Button variant="outline" onClick={() => setAttempt((value) => value + 1)}>
            Try again
          </Button>
        </div>
      )}
    </div>
  );
}
