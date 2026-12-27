import {
  type AddTrackerTag,
  API_PROTOCOL_HEADER,
  type CreateCompletion,
  type CreateReminder,
  type CreateTag,
  type CreateTracker,
  type NotificationSnooze,
  type PushSubscriptionInput,
  pushKeySchema,
  releasesResponseSchema,
  type TxidResponse,
  testPushResponseSchema,
  txidResponseSchema,
  type UpdateCompletion,
  type UpdateHome,
  type UpdateReminder,
  type UpdateTag,
  type UpdateTracker,
  type UpdateUserSettings,
  versionInfoSchema,
} from '@bounce/shared';
import { z } from 'zod';
import { getAuthToken } from './auth';
import { compatibleFetch, mayBeOwnAnswer, observeSignedOut, sendChange } from './compatibility';
import { getServerUrl } from './serverUrl';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /**
     * Whether the Bounce server itself turned the request down. A proxy or a captive portal
     * in front of it, or a server without the route, says nothing about the request.
     */
    readonly refused = false,
    /** Whether the answer has the server's mark, so that it is there, also if this is no refusal. */
    readonly isMarked = false,
  ) {
    super(message);
  }

  isRefusal(status: number, reason: string) {
    return (
      this.refused &&
      this.status === status &&
      refusalReason.safeParse(parseJson(this.message)).data?.error === reason
    );
  }
}

/** Every refusal of Bounce's says why: as text, or as the validator's issues. */
const refusal = z.object({ error: z.union([z.string(), z.looseObject({})]) });

const isRefusal = (response: Response, body: string) =>
  mayBeOwnAnswer(response) && refusal.safeParse(parseJson(body)).success;

const isMarked = ({ headers }: Response) => headers.has(API_PROTOCOL_HEADER);

/** A connection that hangs would otherwise hold up every write queued behind it. */
const WRITE_TIMEOUT_MS = 30_000;

/** Sends a write. All of them are safe to send again (docs/data-model.md). */
async function write(method: string, path: string, body?: object): Promise<TxidResponse> {
  const token = getAuthToken();
  const response = await sendChange(`${getServerUrl()}/api${path}`, {
    method,
    // Only the token says whose request this is; the cookie can be another account's.
    credentials: 'omit',
    signal: AbortSignal.timeout(WRITE_TIMEOUT_MS),
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body && JSON.stringify(body),
  });
  if (!response.ok) {
    const text = await response.text();
    throw new ApiError(response.status, text, isRefusal(response, text), isMarked(response));
  }
  // Something other than the server can answer, such as a proxy's sign-in page. That is no word
  // on the write, so it is an error to retry rather than a Zod one, which would drop it.
  const answer = txidResponseSchema.safeParse(await response.json());
  if (!answer.success)
    throw new ApiError(response.status, 'Unexpected answer to a write', false, isMarked(response));
  return answer.data;
}

/** Push requests answer now or not at all: none of them is queued. */
const PUSH_TIMEOUT_MS = 15_000;
const okSchema = z.object({ ok: z.literal(true) });
const refusalReason = z.object({ error: z.string() });

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * A request that needs the server's answer, as `token`'s account: one browser subscribes for
 * every account signed in on it, not only this page's.
 */
async function request<T extends z.ZodType>(
  method: string,
  path: string,
  schema: T,
  {
    body,
    token = getAuthToken(),
    signal,
  }: { body?: object; token?: string | null; signal?: AbortSignal } = {},
): Promise<z.infer<T>> {
  const response = await compatibleFetch(`${getServerUrl()}/api${path}`, {
    method,
    cache: 'no-store',
    credentials: 'omit',
    signal: signal ?? AbortSignal.timeout(PUSH_TIMEOUT_MS),
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body && JSON.stringify(body),
  });
  if (!response.ok) {
    const text = await response.text();
    // The server's own reason is worth showing; anything else is not.
    const reason = refusalReason.safeParse(parseJson(text));
    throw new ApiError(
      response.status,
      reason.success ? reason.data.error : `The server answered ${response.status}.`,
      isRefusal(response, text),
    );
  }
  return schema.parse(await response.json());
}

/**
 * Version discovery, which skips the protocol gate (`lib/protocol.ts` of the server): an app
 * the server has outgrown must still learn which version to update to.
 */
async function bootstrap<T extends z.ZodType>(path: string, schema: T): Promise<z.infer<T>> {
  const token = getAuthToken();
  const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
  const signal = AbortSignal.timeout(10_000);
  const response = await fetch(`${getServerUrl()}/api${path}`, {
    cache: 'no-store',
    credentials: 'omit',
    headers,
    signal,
  });
  await observeSignedOut(response, new Headers(headers), signal);
  if (!response.ok) throw new ApiError(response.status, `The server answered ${response.status}.`);
  return schema.parse(await response.json());
}

export const api = {
  versionInfo: () => bootstrap('/updates', versionInfoSchema),
  releases: () => bootstrap('/updates/releases', releasesResponseSchema),
  updateHome: (body: UpdateHome) => write('PATCH', '/home', body),
  createTag: (body: CreateTag) => write('POST', '/tags', body),
  updateTag: (id: string, body: UpdateTag) => write('PATCH', `/tags/${id}`, body),
  deleteTag: (id: string) => write('DELETE', `/tags/${id}`),
  createTracker: (body: CreateTracker) => write('POST', '/trackers', body),
  updateTracker: (id: string, body: UpdateTracker) => write('PATCH', `/trackers/${id}`, body),
  removeTracker: (id: string) => write('DELETE', `/trackers/${id}`),
  addTrackerTag: (trackerId: string, body: AddTrackerTag) =>
    write('POST', `/trackers/${trackerId}/tags`, body),
  removeTrackerTag: (trackerId: string, tagId: string) =>
    write('DELETE', `/trackers/${trackerId}/tags/${tagId}`),
  createCompletion: (trackerId: string, body: CreateCompletion) =>
    write('POST', `/trackers/${trackerId}/completions`, body),
  updateCompletion: (trackerId: string, id: string, body: UpdateCompletion) =>
    write('PATCH', `/trackers/${trackerId}/completions/${id}`, body),
  removeCompletion: (trackerId: string, id: string) =>
    write('DELETE', `/trackers/${trackerId}/completions/${id}`),
  createReminder: (body: CreateReminder) => write('POST', '/reminders', body),
  updateReminder: (id: string, body: UpdateReminder) => write('PATCH', `/reminders/${id}`, body),
  snoozeFromNotification: (id: string, body: NotificationSnooze) =>
    write('POST', `/reminders/${id}/snooze`, body),
  removeReminder: (id: string) => write('DELETE', `/reminders/${id}`),
  updateUserSettings: (body: UpdateUserSettings) => write('PATCH', '/user-settings', body),
  pushKey: () => request('GET', '/push/key', pushKeySchema),
  savePushSubscription: (body: PushSubscriptionInput, token: string) =>
    request('POST', '/push/subscriptions', okSchema, { body, token }),
  deletePushSubscription: (endpoint: string, token: string, signal?: AbortSignal) =>
    request('DELETE', '/push/subscriptions', okSchema, { body: { endpoint }, token, signal }),
  testPush: (endpoint: string) =>
    request('POST', '/push/test', testPushResponseSchema, { body: { endpoint } }),
};
