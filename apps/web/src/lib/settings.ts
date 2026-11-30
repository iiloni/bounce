import { z } from 'zod';
import { authClient } from './auth';

const adminUserSchema = z.object({ role: z.literal('admin') });

export function hasAdminRole(user: unknown) {
  return adminUserSchema.safeParse(user).success;
}

/**
 * Whether the server says this account is its admin: false until it answers. A failed
 * refetch keeps the session it last had, so the admin's pages stay listed through it.
 */
export function useAdminAccess() {
  const { data } = authClient.useSession();
  return hasAdminRole(data?.user);
}
