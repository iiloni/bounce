import {
  API_PROTOCOL_HEADER,
  type ProtocolError,
  protocolCompatibility,
  SUPPORTED_API_PROTOCOLS,
} from '@bounce/shared';
import { createMiddleware } from 'hono/factory';

/**
 * Bootstrap and auth requests must work before a client knows the server's protocol. Version
 * discovery is among them, so an app the server has outgrown can still find its update.
 */
export function isExempt(method: string, path: string) {
  if (path.startsWith('/api/auth/')) return true;
  if (method !== 'GET' && method !== 'HEAD') return false;
  return ['/api/health', '/api/compatibility', '/api/updates', '/api/updates/releases'].includes(
    path,
  );
}

/**
 * Marks an answer as Bounce's own. A device drops a queued change only over one of these with an
 * `error` in its JSON body: a proxy in front of the server can refuse a request too, which says
 * nothing about the change (docs/sync.md).
 */
export const markAnswer = createMiddleware(async (c, next) => {
  await next();
  c.res.headers.set(API_PROTOCOL_HEADER, String(SUPPORTED_API_PROTOCOLS.max));
});

export const requireCompatibleProtocol = createMiddleware(async (c, next) => {
  if (isExempt(c.req.method, c.req.path)) return next();
  const header = c.req.header(API_PROTOCOL_HEADER) ?? '';
  const version = /^[1-9]\d*$/.test(header) ? Number(header) : NaN;
  if (
    !Number.isSafeInteger(version) ||
    protocolCompatibility(version, SUPPORTED_API_PROTOCOLS) !== null
  ) {
    c.header('Cache-Control', 'no-store');
    return c.json(
      {
        code: 'INCOMPATIBLE_PROTOCOL',
        error: 'This app and server use incompatible API protocols. Update the app or server.',
        protocol: SUPPORTED_API_PROTOCOLS,
      } satisfies ProtocolError,
      426,
    );
  }
  await next();
});
