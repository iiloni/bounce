import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { createApp } from './app';
import { startBackupSchedule } from './backups/service';
import { env } from './env';
import { appContentSecurityPolicy, securityHeaders } from './lib/securityHeaders';
import { onStopSignal, requestStopper } from './lib/shutdown';
import { startReminderSchedule } from './reminders/scheduler';

// Until any work starts there is nothing to wait for.
let stop = async () => {};
onStopSignal(() => stop());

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

// Nothing below waits, so that no signal comes between the start of any work and the `stop` that
// ends it.
const server = serve(
  {
    fetch: app.fetch,
    port: env.PORT,
    serverOptions: {
      // For a whole request, body included. Node's five minutes would cut off a large backup that
      // is uploaded over a slow connection.
      requestTimeout: 60 * 60 * 1000,
      // Longer than a proxy in front keeps an idle connection: 2 minutes in Caddy, 90 seconds in
      // Traefik and 60 in nginx by default. After Node's 5 seconds, a proxy could send a request just
      // as the server closed the connection. It can't know whether a POST arrived, so it answers 502
      // instead of sending it again.
      keepAliveTimeout: 3 * 60 * 1000,
    },
  },
  (info) => {
    console.log(`Bounce server listening on http://localhost:${info.port}`);
  },
);
const reminderSchedule = startReminderSchedule();
const backupSchedule = startBackupSchedule();

// A device asks for its changes again, and such a request stays open for up to 20 seconds.
const stopRequests = requestStopper(server, { cut: (path) => path.startsWith('/api/shapes/') });

stop = async () => {
  backupSchedule.startNoMore();
  await Promise.allSettled([
    // No request hands it anything, so a slow push service has all of the time.
    reminderSchedule.stop(),
    // One of the last requests can still start a backup or restore.
    stopRequests().then(() => backupSchedule.stop()),
  ]);
};
