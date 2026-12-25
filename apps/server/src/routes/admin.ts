import { randomBytes } from 'node:crypto';
import { adminUserSchema, listUsersSchema, updateUserRoleSchema } from '@bounce/shared';
import { zValidator } from '@hono/zod-validator';
import { and, asc, count, eq, ilike, inArray, isNull, notExists, or } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { auth } from '../auth';
import type { AppEnv } from '../context';
import { db } from '../db/client';
import { account, homeMembers, homes, invites, session, trackers, user } from '../db/schema';
import { lockAdminMutation, requireAdmin } from '../lib/requireAdmin';
import { backupRoutes } from './backups';
import { inviteRoutes } from './invites';

const userColumns = {
  id: user.id,
  name: user.name,
  email: user.email,
  role: user.role,
  createdAt: user.createdAt,
  lastLoginAt: user.lastLoginAt,
};

const idParam = zValidator('param', z.object({ id: z.string().min(1).max(128) }));
export const adminRoutes = new Hono<AppEnv>()
  .use(async (c, next) => {
    c.header('Cache-Control', 'no-store');
    await next();
  })
  .use(requireAdmin)
  .get('/users', zValidator('query', listUsersSchema), async (c) => {
    const { search, offset, limit } = c.req.valid('query');
    const pattern = `%${search.replace(/[\\%_]/g, '\\$&')}%`;
    const filter = search ? or(ilike(user.name, pattern), ilike(user.email, pattern)) : undefined;
    // The admin directory is intentionally server-wide (Throw's ADR 0018).
    const [rows, totals] = await Promise.all([
      db
        .select(userColumns)
        .from(user)
        .where(filter)
        .orderBy(asc(user.createdAt), asc(user.id))
        .limit(limit)
        .offset(offset),
      db.select({ total: count() }).from(user).where(filter),
    ]);
    c.header('Cache-Control', 'no-store');
    return c.json({
      users: rows.map((row) =>
        adminUserSchema.parse({
          ...row,
          createdAt: row.createdAt.toISOString(),
          lastLoginAt: row.lastLoginAt?.toISOString() ?? null,
        }),
      ),
      total: totals[0]?.total ?? 0,
    });
  })
  .patch('/users/:id/role', idParam, zValidator('json', updateUserRoleSchema), async (c) => {
    const actorId = c.get('user')!.id;
    const { id } = c.req.valid('param');
    const { role } = c.req.valid('json');
    if (id === actorId) return c.json({ error: 'You cannot change your own role' }, 409);
    const result = await db.transaction(async (tx) => {
      if (!(await lockAdminMutation(tx, actorId))) return 'forbidden';
      const [updated] = await tx
        .update(user)
        .set({ role })
        .where(eq(user.id, id))
        .returning(userColumns);
      // Their unused links would go on making accounts after they may no longer invite anyone.
      if (updated && role !== 'admin')
        await tx.delete(invites).where(and(eq(invites.createdBy, id), isNull(invites.usedAt)));
      return updated ?? null;
    });
    if (result === 'forbidden') return c.json({ error: 'Admin access required' }, 403);
    if (!result) return c.json({ error: 'User not found' }, 404);
    return c.json(
      adminUserSchema.parse({
        ...result,
        createdAt: result.createdAt.toISOString(),
        lastLoginAt: result.lastLoginAt?.toISOString() ?? null,
      }),
    );
  })
  .post('/users/:id/reset-password', idParam, async (c) => {
    const actorId = c.get('user')!.id;
    const { id } = c.req.valid('param');
    if (id === actorId)
      return c.json({ error: 'Change your own password in Account settings' }, 409);
    const temporaryPassword = randomBytes(18).toString('base64url');
    const password = await (await auth.$context).password.hash(temporaryPassword);
    const result = await db.transaction(async (tx) => {
      if (!(await lockAdminMutation(tx, actorId))) return 'forbidden';
      const [target] = await tx
        .select({ id: user.id })
        .from(user)
        .where(eq(user.id, id))
        .for('update');
      if (!target) return 'missing';
      const changed = await tx
        .update(account)
        .set({ password })
        .where(and(eq(account.userId, id), eq(account.providerId, 'credential')))
        .returning({ id: account.id });
      if (!changed.length) return 'no-password';
      await tx.delete(session).where(eq(session.userId, id));
      return 'reset';
    });
    if (result === 'forbidden') return c.json({ error: 'Admin access required' }, 403);
    if (result === 'missing') return c.json({ error: 'User not found' }, 404);
    if (result === 'no-password')
      return c.json({ error: 'This account does not use a password' }, 409);
    return c.json({ temporaryPassword });
  })
  .delete('/users/:id', idParam, async (c) => {
    const actorId = c.get('user')!.id;
    const { id } = c.req.valid('param');
    if (id === actorId) return c.json({ error: 'You cannot delete your own account here' }, 409);
    const result = await db.transaction(async (tx) => {
      if (!(await lockAdminMutation(tx, actorId))) return 'forbidden';
      const memberships = async () =>
        (
          await tx
            .select({ id: homeMembers.homeId })
            .from(homeMembers)
            .where(eq(homeMembers.userId, id))
            .orderBy(homeMembers.homeId)
        ).map((row) => row.id);
      // Their homes' trackers, then the homes, then the user: a zone change holds the trackers
      // before the home, and a write to a tracker holds it before its rows refer to the user.
      const lockHomes = async (homeIds: string[]) => {
        if (homeIds.length === 0) return;
        const lockTrackers = () =>
          tx
            .select({ id: trackers.id })
            .from(trackers)
            .where(inArray(trackers.homeId, homeIds))
            .orderBy(trackers.homeId, trackers.id)
            .for('no key update');
        await lockTrackers();
        await tx
          .select({ id: homes.id })
          .from(homes)
          .where(inArray(homes.id, homeIds))
          .orderBy(homes.id)
          .for('update');
        // Any made before the homes were held: none can be made now.
        await lockTrackers();
      };
      const first = await memberships();
      await lockHomes(first);
      // Block new memberships for this user while their homes go.
      const [target] = await tx
        .select({ id: user.id })
        .from(user)
        .where(eq(user.id, id))
        .for('update');
      if (!target) return null;
      const memberOf = await memberships();
      // Only a membership made in between, which nothing makes yet, is held out of order.
      await lockHomes(memberOf.filter((homeId) => !first.includes(homeId)));
      await tx.delete(user).where(eq(user.id, id));
      if (memberOf.length) {
        // Their home goes with everything in it. One somebody else belongs to would stay.
        await tx
          .delete(homes)
          .where(
            and(
              inArray(homes.id, memberOf),
              notExists(tx.select().from(homeMembers).where(eq(homeMembers.homeId, homes.id))),
            ),
          );
      }
      return true;
    });
    if (result === 'forbidden') return c.json({ error: 'Admin access required' }, 403);
    if (!result) return c.json({ error: 'User not found' }, 404);
    return c.json({ ok: true });
  })
  .route('/invites', inviteRoutes)
  .route('/backups', backupRoutes);
