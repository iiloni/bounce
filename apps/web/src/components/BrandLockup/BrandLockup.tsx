import { APP_NAMES, type ReleaseChannel } from '@bounce/shared';

/** A neutral stand-in until Bounce has a brand: a plain ring beside the channel's name. */
export function BrandLockup({
  channel = import.meta.env.BOUNCE_CHANNEL,
}: {
  channel?: ReleaseChannel;
}) {
  return (
    <h1 className="flex items-center gap-3 font-bold font-display text-4xl tracking-tight">
      <span aria-hidden className="size-8 rounded-full border-4 border-brand" />
      {APP_NAMES[channel]}
    </h1>
  );
}
