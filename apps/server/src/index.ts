import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { createApp } from './app';
import { startBackupSchedule } from './backups/service';
import { env } from './env';
import { appContentSecurityPolicy, securityHeaders } from './lib/securityHeaders';
import { startReminderSchedule } from './reminders/scheduler';

const webDist = env.WEB_DIST_DIR;
const indexHtml = webDist ? await readFile(join(webDist, 'index.html'), 'utf8') : null;

const app = new Hono()
  .use(
    securityHeaders({
      app: indexHtml ? appContentSecurityPolicy(indexHtml) : null,
      https: env.BETTER_AUTH_URL.startsWith('https:'),
    }),
  )
  .route('/', createApp());

if (webDist && indexHtml !== null) {
  app.use('/*', async (c, next) => {
    if (c.req.path === '/sw.js' || c.req.path === '/build.json') {
      c.header('Cache-Control', 'no-store');
    } else if (!c.req.path.startsWith('/assets/')) {
      c.header('Cache-Control', 'no-cache');
    }
    await next();
  });
  app.use('/*', serveStatic({ root: webDist }));
  // Client-side routes fall back to the SPA shell. A missing script must not be answered with it.
  app.get('*', (c) =>
    /^\/(api|assets)(\/|$)/.test(c.req.path) ? c.notFound() : c.html(indexHtml),
  );
}

const server = serve(
  {
    fetch: app.fetch,
    port: env.PORT,
    // For a whole request, body included. Node's five minutes would cut off a large backup that
    // is uploaded over a slow connection.
    serverOptions: { requestTimeout: 60 * 60 * 1000 },
  },
  (info) => {
    console.log(`Bounce server listening on http://localhost:${info.port}`);
  },
);
startReminderSchedule();
startBackupSchedule();

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    server.close(() => process.exit(0));
    // A request that will not finish must not hold up a restart.
    setTimeout(() => process.exit(0), 5000).unref();
  });
}
