import {
  Bell,
  CircleUser,
  DatabaseBackup,
  Download,
  House,
  type LucideIcon,
  Palette,
  Tags,
  Users,
} from 'lucide-react';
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

/**
 * The pages of Settings, in the order they are listed. Each has a route file under
 * `routes/_app/settings/`.
 */
export const SETTINGS_PAGES = [
  { path: '/settings/appearance', label: 'Appearance', icon: Palette, section: 'You' },
  { path: '/settings/account', label: 'Account', icon: CircleUser, section: 'You' },
  { path: '/settings/notifications', label: 'Notifications', icon: Bell, section: 'You' },
  { path: '/settings/update', label: 'Update', icon: Download, section: 'You' },
  { path: '/settings/home', label: 'Home', icon: House, section: 'Home' },
  { path: '/settings/tags', label: 'Tags', icon: Tags, section: 'Home' },
  { path: '/settings/admin/users', label: 'Users', icon: Users, section: 'Admin' },
  { path: '/settings/admin/backups', label: 'Backups', icon: DatabaseBackup, section: 'Admin' },
] as const satisfies ReadonlyArray<{
  path: string;
  label: string;
  icon: LucideIcon;
  section: 'You' | 'Home' | 'Admin';
}>;

export type SettingsPage = (typeof SETTINGS_PAGES)[number];

/** The page that installs updates, marked with `UpdateDot` while one is waiting. */
export const UPDATE_SETTINGS_PATH = '/settings/update' satisfies SettingsPath;

/** Where Settings opens, and where a page this account cannot open sends it. */
export const DEFAULT_SETTINGS_PATH = SETTINGS_PAGES[0].path;
export type SettingsPath = SettingsPage['path'];

/** The pages under their section names; the admin's only for the admin. */
export function settingsSectionsFor(admin: boolean) {
  return (['You', 'Home', 'Admin'] as const)
    .filter((section) => section !== 'Admin' || admin)
    .map((label) => ({ label, pages: SETTINGS_PAGES.filter((page) => page.section === label) }));
}

export function isSettingsPath(pathname: string) {
  return pathname === '/settings' || pathname.startsWith('/settings/');
}

export function settingsPageFor(pathname: string): SettingsPage | null {
  const path = pathname.length > 1 ? pathname.replace(/\/$/, '') : pathname;
  return SETTINGS_PAGES.find((page) => page.path === path) ?? null;
}
