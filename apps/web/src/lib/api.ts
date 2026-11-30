import {
  type CreateCategory,
  type TxidResponse,
  txidResponseSchema,
  type UpdateCategory,
  type UpdateHome,
} from '@bounce/shared';
import { z } from 'zod';
import { getAuthToken } from './auth';
import { compatibleFetch } from './compatibility';
import { getServerUrl } from './serverUrl';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** Refused because it went with a token this device has since replaced. */
    readonly staleToken = false,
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
    const stale = response.status === 401 && token !== getAuthToken();
    const text = await response.text();
    throw new ApiError(response.status, text, stale, isRefusal(text));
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
};
