interface ImportMetaEnv {
  readonly BOUNCE_CHANNEL: 'stable' | 'preview' | 'dev';
  /** The server a bundled development app is pinned to, or empty. */
  readonly BOUNCE_DEV_SERVER_URL: string;
  /** `true` in a production build, which has a service worker. */
  readonly BOUNCE_WEB_BUILD: 'true' | 'false';
  readonly BOUNCE_BUILD_ID: string;
}
