import type { MiddlewareHandler } from 'hono';

/**
 * Logs each request and its response, as Hono's logger does, built from the request rather
 * than from that logger's text, with the method, path and query only: no header, and so no
 * credential, reaches the log.
 */
export const requestLogger: MiddlewareHandler = async (c, next) => {
  const { pathname, search } = new URL(c.req.url);
  const path = pathname + search;
  const start = performance.now();
  console.log(`<-- ${c.req.method} ${path}`);
  await next();
  const elapsed = Math.round(performance.now() - start);
  console.log(`--> ${c.req.method} ${path} ${c.res.status} ${elapsed}ms`);
};
