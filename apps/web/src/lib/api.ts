import {
  type AddTrackerTag,
  type CreateCategory,
  type CreateCompletion,
  type CreateTag,
  type CreateTracker,
  type TxidResponse,
  txidResponseSchema,
  type UpdateCategory,
  type UpdateCompletion,
  type UpdateHome,
  type UpdateTag,
  type UpdateTracker,
} from '@bounce/shared';
import { z } from 'zod';
import { getAuthToken } from './auth';
import { compatibleFetch } from './compatibility';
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
  ) {
    super(message);
  }
}

const refusal = z.object({ error: z.unknown().refine((error) => error !== undefined) });

function isRefusal(body: string) {
  try {
    return refusal.safeParse(JSON.parse(body)).success;
  } catch {
    return false;
  }
}

/** A connection that hangs would otherwise hold up every write queued behind it. */
const WRITE_TIMEOUT_MS = 30_000;

/** Sends a write. All of them are safe to send again (docs/data-model.md). */
async function write(method: string, path: string, body?: object): Promise<TxidResponse> {
  const token = getAuthToken();
  const response = await compatibleFetch(`${getServerUrl()}/api${path}`, {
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
    throw new ApiError(response.status, text, isRefusal(text));
  }
  // Something other than the server can answer, such as a proxy's sign-in page. That is no word
  // on the write, so it is an error to retry rather than a Zod one, which would drop it.
  const answer = txidResponseSchema.safeParse(await response.json().catch(() => null));
  if (!answer.success) throw new Error('Unexpected answer to a write');
  return answer.data;
}

export const api = {
  updateHome: (body: UpdateHome) => write('PATCH', '/home', body),
  createCategory: (body: CreateCategory) => write('POST', '/categories', body),
  updateCategory: (id: string, body: UpdateCategory) => write('PATCH', `/categories/${id}`, body),
  deleteCategory: (id: string) => write('DELETE', `/categories/${id}`),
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
};
