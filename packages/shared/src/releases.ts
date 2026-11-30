import { z } from 'zod';

export const releaseChannelSchema = z.enum(['stable', 'preview', 'dev']);
export type ReleaseChannel = z.infer<typeof releaseChannelSchema>;

/** The app's name on each channel, as it will be installed beside the others. */
export const APP_NAMES: Record<ReleaseChannel, string> = {
  stable: 'Bounce',
  preview: 'Bounce Preview',
  dev: 'Bounce Dev',
};
