import { z } from 'zod';

/** Where releases are published, and the only place the Android app downloads updates from. */
export const GITHUB_REPOSITORY = 'iiloni/bounce';
export const REPOSITORY_URL = `https://github.com/${GITHUB_REPOSITORY}`;
export const RELEASES_URL = `${REPOSITORY_URL}/releases`;

export const releaseChannelSchema = z.enum(['stable', 'preview', 'dev']);
export type ReleaseChannel = z.infer<typeof releaseChannelSchema>;

/** The app's name on each channel, as it will be installed beside the others. */
export const APP_NAMES: Record<ReleaseChannel, string> = {
  stable: 'Bounce',
  preview: 'Bounce Preview',
  dev: 'Bounce Dev',
};

/** A server's or an installed app's release; `version` is null on a development build. */
export const versionInfoSchema = z.object({
  version: z.string().nullable(),
  channel: releaseChannelSchema,
});
export type VersionInfo = z.infer<typeof versionInfoSchema>;

/** Static web build metadata; deliberately outside the service worker's precache. */
export const webBuildSchema = z.object({ id: z.uuid() });
export type WebBuild = z.infer<typeof webBuildSchema>;

/**
 * A release version: `MAJOR.MINOR.PATCH` with no leading zeroes, and `-preview` on the preview
 * channel. Anything else, including development builds' `0.0.0-dev`, is null.
 */
export function parseReleaseVersion(version: string | null) {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-preview)?$/.exec(version ?? '');
  if (!match || match[0] !== version) return null;
  return {
    parts: match.slice(1, 4).map(BigInt),
    channel: match[4] ? ('preview' as const) : ('stable' as const),
  };
}

/** Orders core versions numerically; a stable release comes after its own preview. */
export function compareReleaseVersions(left: string, right: string) {
  const a = parseReleaseVersion(left);
  const b = parseReleaseVersion(right);
  if (!a || !b) throw new Error('Invalid release version');
  for (let index = 0; index < a.parts.length; index++) {
    if (a.parts[index] !== b.parts[index]) return a.parts[index]! > b.parts[index]! ? 1 : -1;
  }
  if (a.channel === b.channel) return 0;
  return a.channel === 'stable' ? 1 : -1;
}

/** Whether the Android app can install the server's exact version: newer, in its own channel. */
export function androidUpdateAvailable(app: VersionInfo | null, server: VersionInfo | null) {
  if (!app?.version || !server?.version || app.channel !== server.channel) return false;
  const installed = parseReleaseVersion(app.version);
  const target = parseReleaseVersion(server.version);
  return Boolean(
    installed &&
      target &&
      installed.channel === app.channel &&
      target.channel === server.channel &&
      compareReleaseVersions(server.version, app.version) > 0,
  );
}

export const releaseSchema = z.object({
  version: z.string(),
  name: z.string(),
  publishedAt: z.iso.datetime(),
});
export const releasesResponseSchema = z.object({
  channel: releaseChannelSchema,
  releases: z.array(releaseSchema),
});
export type ReleasesResponse = z.infer<typeof releasesResponseSchema>;
