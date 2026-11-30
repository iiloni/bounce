interface ImportMetaEnv {
  readonly BOUNCE_CHANNEL: 'stable' | 'preview' | 'dev';
  /** `true` in a production build, which has a service worker. */
  readonly BOUNCE_WEB_BUILD: 'true' | 'false';
  readonly BOUNCE_BUILD_ID: string;
}
