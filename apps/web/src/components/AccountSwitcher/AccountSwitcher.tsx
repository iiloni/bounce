import { useState } from 'react';
import { accountLabel } from '@/components/AccountAvatar/AccountAvatar';
import { Hint } from '@/components/Hint/Hint';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useBackHandler } from '@/lib/backButton';
import { cn } from '@/lib/utils';
import { AccountList } from './AccountList';
import { AccountSwipeButton } from './AccountSwipeButton';
import { useDeviceAccounts } from './deviceAccounts';

/**
 * The account in use (Throw's ADR 0016). A swipe across its avatar changes to the next or
 * previous account; a click opens the list of them.
 */
export function AccountSwitcher() {
  const { accounts, current } = useDeviceAccounts();
  const [open, setOpen] = useState(false);
  useBackHandler(open, () => setOpen(false));
  if (!current) return null;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Hint label={accountLabel(current)} side="bottom" disabled={open}>
        <PopoverTrigger asChild>
          <AccountSwipeButton
            accounts={accounts}
            current={current}
            className={cn(
              'flex size-11 shrink-0 items-center justify-center rounded-full outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring',
              open && 'bg-accent',
            )}
          />
        </PopoverTrigger>
      </Hint>
      <PopoverContent
        align="end"
        collisionPadding={12}
        className="w-[min(20rem,calc(100vw-1.5rem))] p-2"
      >
        <AccountList onLeave={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}
