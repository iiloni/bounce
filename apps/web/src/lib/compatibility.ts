import {
  API_PROTOCOL_HEADER,
  API_PROTOCOL_VERSION,
  type CompatibilityIssue,
  protocolCompatibility,
  protocolErrorSchema,
  protocolRangeSchema,
} from '@bounce/shared';
import { getAuthToken } from './auth';
import { getServerUrl } from './serverUrl';
import { getSyncStatus, updateSyncStatus } from './syncStatus';

export class CompatibilityError extends Error {
  constructor(readonly issue: CompatibilityIssue) {
    super(issue === 'client-too-old' ? 'Waiting for an app update' : 'Waiting for a server update');
  }
}

let checkedUntil = 0;
let checking: Promise<void> | null = null;

/** The bootstrap endpoint is stable and public, including when data requests are blocked. */
export function checkCompatibility(force = false): Promise<void> {
  if (!force && Date.now() < checkedUntil) return Promise.resolve();
  checking ??= (async () => {
    const response = await fetch(`${getServerUrl()}/api/compatibility`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    });
    // Not a Bounce server, or one behind a proxy that hides the route. Never send it writes.
    if (response.status === 404) {
      updateSyncStatus({ incompatibility: 'server-too-old' });
    } else {
      if (!response.ok) throw new Error('Could not check API compatibility');
      const range = protocolRangeSchema.safeParse(await response.json());
      // A malformed bootstrap response is retryable, never a Zod write-validation failure.
      if (!range.success) throw new Error('Could not verify API compatibility');
      updateSyncStatus({
        incompatibility: protocolCompatibility(API_PROTOCOL_VERSION, range.data),
      });
    }
    checkedUntil = Date.now() + 60_000;
  })().finally(() => {
    checking = null;
  });
  return checking;
}

export async function ensureCompatible() {
  await checkCompatibility();
  const { incompatibility } = getSyncStatus();
  if (incompatibility) throw new CompatibilityError(incompatibility);
}

/** Also handles a server upgrade between the bootstrap check and an actual request. */
export async function observeProtocolResponse(response: Response) {
  if (response.status !== 426) return;
  const error = protocolErrorSchema.safeParse(await response.clone().json());
  if (!error.success) throw new Error('Could not verify API compatibility');
  const issue = protocolCompatibility(API_PROTOCOL_VERSION, error.data.protocol);
  if (!issue) throw new Error('The server rejected a supported API protocol');
  updateSyncStatus({ incompatibility: issue });
  checkedUntil = Date.now() + 60_000;
  throw new CompatibilityError(issue);
}

/**
 * Whether a request went with a token this device has since replaced, as a password change
 * does: its 401 is about that old session, not the current one.
 */
function sentStaleToken(headers: Headers) {
  const sent = headers.get('authorization');
  const token = getAuthToken();
  return sent !== null && token !== null && sent !== `Bearer ${token}`;
}

function headersOf(input: Parameters<typeof fetch>[0], init?: RequestInit) {
  const headers = new Headers(input instanceof Request ? input.headers : undefined);
  new Headers(init?.headers).forEach((value, key) => {
    headers.set(key, value);
  });
  return headers;
}

export const compatibleFetch: typeof fetch = async (input, init) => {
  await ensureCompatible();
  const headers = headersOf(input, init);
  headers.set(API_PROTOCOL_HEADER, String(API_PROTOCOL_VERSION));
  const response = await fetch(input, { ...init, headers });
  if (response.status === 401 && !sentStaleToken(headers)) updateSyncStatus({ signedOut: true });
  await observeProtocolResponse(response);
  return response;
};
