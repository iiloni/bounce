import { z } from 'zod';

export const releaseChannelSchema = z.enum(['stable', 'preview', 'dev']);
export type ReleaseChannel = z.infer<typeof releaseChannelSchema>;

/** The app's name on each channel, as it will be installed beside the others. */
export const APP_NAMES: Record<ReleaseChannel, string> = {
  stable: 'Bounce',
  preview: 'Bounce Preview',
  dev: 'Bounce Dev',
};

/** Static web build metadata; deliberately outside the service worker's precache. */
export const webBuildSchema = z.object({ id: z.uuid() });
export type WebBuild = z.infer<typeof webBuildSchema>;
