import {
  API_PROTOCOL_HEADER,
  API_PROTOCOL_VERSION,
  healthSchema,
  inviteFromText,
} from '@bounce/shared';
import { type FormEvent, useState } from 'react';
import { BrandLockup } from '@/components/BrandLockup/BrandLockup';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { authReturnTo } from '@/lib/authRedirect';
import { loadPage } from '@/lib/pageLoad';
import { getServerUrl, setServerUrl } from '@/lib/serverUrl';

/** What was typed or pasted, as an address. Addresses are said and copied without `https://`. */
function parseAddress(text: string) {
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(text) ? text : `https://${text}`);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url : null;
  } catch {
    return null;
  }
}

async function isBounceServer(address: URL) {
  try {
    const response = await fetch(new URL('/api/health', address), {
      credentials: 'omit',
      cache: 'no-store',
      // Only a Bounce server lets another origin send this header, so Catch's and Throw's, which
      // answer the same path the same way, are told apart.
      headers: { [API_PROTOCOL_HEADER]: String(API_PROTOCOL_VERSION) },
      signal: AbortSignal.timeout(15_000),
    });
    return response.ok && healthSchema.safeParse(await response.json()).success;
  } catch {
    return false;
  }
}

/** Asks which Bounce server the app connects to. An invite link names its server too. */
export function ServerSetup({ returnTo }: { returnTo?: string }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = String(new FormData(event.currentTarget).get('url')).trim();
    const address = parseAddress(text);
    setPending(true);
    setError(null);
    if (!address || !(await isBounceServer(address))) {
      setPending(false);
      setError('Could not reach a Bounce server at that address.');
      return;
    }
    setServerUrl(address.origin);
    const invite = text.includes('#') ? inviteFromText(text) : null;
    // A full load, so the auth client and sync pick up the new server.
    loadPage(
      authReturnTo(
        returnTo ? `/login?${new URLSearchParams({ redirect: returnTo })}` : '/login',
        invite ? `#invite=${invite}` : window.location.hash,
      ),
    );
  }

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 px-4 pt-[calc(var(--safe-top)+1rem)] pb-[calc(max(var(--safe-bottom),var(--keyboard))+1rem)]">
      <BrandLockup orientation="stacked" iconSize={96} />
      <form onSubmit={submit} className="flex w-full max-w-sm flex-col gap-3">
        <h1 className="text-center font-bold font-display text-2xl">Connect to your server</h1>
        <Input
          name="url"
          inputMode="url"
          autoCapitalize="none"
          autoComplete="url"
          autoCorrect="off"
          spellCheck={false}
          required
          defaultValue={getServerUrl()}
          placeholder="https://bounce.example.com"
          aria-label="Server address"
        />
        <p className="text-muted-foreground text-sm">Or paste an invite link you were sent.</p>
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
        <Button type="submit" disabled={pending}>
          {pending ? 'Connecting…' : 'Connect'}
        </Button>
      </form>
    </main>
  );
}
