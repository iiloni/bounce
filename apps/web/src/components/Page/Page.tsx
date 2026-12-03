import type { ReactNode } from 'react';
import { PageHeader } from '@/components/PageHeader/PageHeader';
import { SessionNotice } from '@/components/SessionNotice/SessionNotice';
import { cn } from '@/lib/utils';

/**
 * A page of the app: its header, why the server turns it down if it does, and its content.
 * A `wide` page has room on a desktop for a column beside its content, as Settings lists its
 * pages.
 */
export function Page({
  title,
  wide = false,
  children,
}: {
  title: string;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        'mx-auto flex w-full max-w-2xl flex-col',
        wide ? 'md:max-w-5xl' : 'md:max-w-3xl',
      )}
    >
      <PageHeader title={title} />
      <div className="flex flex-col gap-6 pt-4 pr-[max(1rem,var(--safe-right))] pl-[max(1rem,var(--safe-left))] md:px-8">
        <SessionNotice />
        {children}
      </div>
    </div>
  );
}
