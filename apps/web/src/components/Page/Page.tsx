import type { ReactNode } from 'react';
import { PageHeader } from '@/components/PageHeader/PageHeader';
import { SessionNotice } from '@/components/SessionNotice/SessionNotice';

/** A page of the app: its header, why the server turns it down if it does, and its content. */
export function Page({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col md:max-w-3xl">
      <PageHeader title={title} />
      <div className="flex flex-col gap-6 pt-4 pr-[max(1rem,var(--safe-right))] pl-[max(1rem,var(--safe-left))] md:px-8 md:pt-0">
        <SessionNotice />
        {children}
      </div>
    </div>
  );
}
