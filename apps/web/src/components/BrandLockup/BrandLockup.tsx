import { APP_NAMES, type ReleaseChannel } from '@bounce/shared';
import { cn } from '@/lib/utils';

/** A neutral stand-in until Bounce has a brand: a plain ring beside the channel's name. */
export function BrandLockup({
  channel = import.meta.env.BOUNCE_CHANNEL,
  size = 'large',
}: {
  channel?: ReleaseChannel;
  size?: 'large' | 'small';
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center font-bold font-display tracking-tight',
        size === 'large' ? 'gap-3 text-4xl' : 'gap-2 text-xl',
      )}
    >
      <span
        aria-hidden
        className={cn(
          'shrink-0 rounded-full border-brand',
          size === 'large' ? 'size-8 border-4' : 'size-5 border-3',
        )}
      />
      {APP_NAMES[channel]}
    </span>
  );
}
