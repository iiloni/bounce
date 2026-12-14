import type {
  CompletionKind,
  Energy,
  Escalation,
  Notes,
  Priority,
  ReminderKind,
  ReminderTimes,
  RemovedCompletion,
  ScheduleType,
  SnoozeMinutes,
  TagColor,
  TagIconName,
  TrackerSchedule,
} from '@bounce/shared';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

const createdAt = () => timestamp({ withTimezone: true }).notNull().defaultNow();
const updatedAt = () =>
  timestamp({ withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

// Better Auth tables. Field names must match what Better Auth expects.

export const user = pgTable('user', {
  id: text().primaryKey(),
  name: text().notNull(),
  email: text().notNull().unique(),
  emailVerified: boolean().notNull().default(false),
  image: text(),
  role: text().notNull().default('user'),
  lastLoginAt: timestamp({ withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const session = pgTable(
  'session',
  {
    id: text().primaryKey(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    token: text().notNull().unique(),
    ipAddress: text(),
    userAgent: text(),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [index().on(table.userId)],
);

export const account = pgTable(
  'account',
  {
    id: text().primaryKey(),
    accountId: text().notNull(),
    providerId: text().notNull(),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    accessToken: text(),
    refreshToken: text(),
    idToken: text(),
    accessTokenExpiresAt: timestamp({ withTimezone: true }),
    refreshTokenExpiresAt: timestamp({ withTimezone: true }),
    scope: text(),
    password: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [index().on(table.userId)],
);

export const verification = pgTable(
  'verification',
  {
    id: text().primaryKey(),
    identifier: text().notNull(),
    value: text().notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [index().on(table.identifier)],
);

// Invite hashes and their claim history are server-only (Throw's ADR 0018).
export const invites = pgTable(
  'invites',
  {
    id: uuid().primaryKey().defaultRandom(),
    tokenHash: text().notNull().unique(),
    label: text().notNull().default(''),
    createdBy: text()
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    usedAt: timestamp({ withTimezone: true }),
    usedBy: text().references(() => user.id, { onDelete: 'set null' }),
  },
  (table) => [index().on(table.createdBy), index().on(table.usedBy)],
);

// App tables. Rows belong to a home, and a user reaches them through membership, never
// through a user id of their own (ADR 0002).

export const homes = pgTable('homes', {
  id: uuid().primaryKey(),
  /** IANA name: the zone its due dates are in. */
  timeZone: text().notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const homeMembers = pgTable(
  'home_members',
  {
    homeId: uuid()
      .notNull()
      .references(() => homes.id, { onDelete: 'cascade' }),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
  },
  (table) => [primaryKey({ columns: [table.homeId, table.userId] }), index().on(table.userId)],
);

export const tags = pgTable(
  'tags',
  {
    homeId: uuid()
      .notNull()
      .references(() => homes.id, { onDelete: 'cascade' }),
    id: uuid().notNull(),
    name: text().notNull(),
    parentId: uuid(),
    icon: text().$type<TagIconName>(),
    color: text().$type<TagColor>(),
    position: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    primaryKey({ columns: [table.homeId, table.id] }),
    foreignKey({
      columns: [table.homeId, table.parentId],
      foreignColumns: [table.homeId, table.id],
    }).onDelete('cascade'),
    index().on(table.homeId, table.parentId),
    uniqueIndex('tags_home_color_unique')
      .on(table.homeId, table.color)
      .where(sql`${table.color} IS NOT NULL`),
    check(
      'tags_root_appearance',
      sql`${table.parentId} IS NULL OR (${table.icon} IS NULL AND ${table.color} IS NULL)`,
    ),
  ],
);

export const trackers = pgTable(
  'trackers',
  {
    homeId: uuid()
      .notNull()
      .references(() => homes.id, { onDelete: 'cascade' }),
    id: uuid().notNull(),
    name: text().notNull(),
    notes: jsonb().$type<Notes>(),
    primaryTagId: uuid(),
    /** With `schedule`, one field: they are written together. */
    scheduleType: text().$type<ScheduleType>().notNull(),
    schedule: jsonb().$type<TrackerSchedule['schedule']>().notNull(),
    leadDays: integer(),
    escalation: text().$type<Escalation>().notNull(),
    priority: text().$type<Priority>().notNull(),
    durationMinutes: integer(),
    energy: text().$type<Energy>(),
    deletedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    primaryKey({ columns: [table.homeId, table.id] }),
    // Branch deletion clears primary_tag_id first, preserving the composite key’s home_id.
    foreignKey({
      columns: [table.homeId, table.primaryTagId],
      foreignColumns: [tags.homeId, tags.id],
    }),
    index().on(table.homeId, table.primaryTagId),
  ],
);

export const trackerTags = pgTable(
  'tracker_tags',
  {
    homeId: uuid().notNull(),
    trackerId: uuid().notNull(),
    tagId: uuid().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.homeId, table.trackerId, table.tagId] }),
    foreignKey({
      columns: [table.homeId, table.trackerId],
      foreignColumns: [trackers.homeId, trackers.id],
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.homeId, table.tagId],
      foreignColumns: [tags.homeId, tags.id],
    }).onDelete('cascade'),
    index().on(table.homeId, table.tagId),
  ],
);

/** When something was done (`CompletionDates` of the engine). */
const completionDates = () => ({
  completedAt: timestamp({ withTimezone: true }).notNull(),
  timeKnown: boolean().notNull(),
  completedOn: date().notNull(),
  zone: text().notNull(),
});

/** Written only under a lock on the tracker's row (lib/completions.ts). */
export const completions = pgTable(
  'completions',
  {
    homeId: uuid().notNull(),
    id: uuid().notNull(),
    trackerId: uuid().notNull(),
    ...completionDates(),
    dueOn: date(),
    outsideWindow: boolean().notNull(),
    initial: boolean().notNull(),
    /** Fixed. A use of a usage tracker, or the tracker done; rows from before uses are done. */
    kind: text().$type<CompletionKind>().notNull().default('complete'),
    note: text(),
    completedBy: text().references(() => user.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ columns: [table.homeId, table.id] }),
    foreignKey({
      columns: [table.homeId, table.trackerId],
      foreignColumns: [trackers.homeId, trackers.id],
    }).onDelete('cascade'),
    index().on(table.homeId, table.trackerId),
    index().on(table.completedBy),
    // A use is for nothing, and is never the Last Done entry.
    check(
      'completions_kind',
      sql`${table.kind} = 'complete' OR (${table.kind} = 'use' AND ${table.dueOn} IS NULL AND NOT ${table.initial} AND NOT ${table.outsideWindow})`,
    ),
  ],
);

/**
 * Server-only: the ids that can no longer be made into completions, and what undoing their
 * removal restores. It outlives its tracker, so it does not refer to one.
 */
export const completionTombstones = pgTable(
  'completion_tombstones',
  {
    homeId: uuid()
      .notNull()
      .references(() => homes.id, { onDelete: 'cascade' }),
    id: uuid().notNull(),
    deletedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    /** Null when its completion never arrived, so there is nothing to restore. */
    removed: jsonb().$type<CompletionRemoval>(),
  },
  (table) => [primaryKey({ columns: [table.homeId, table.id] })],
);

/** What a tombstone keeps of a completion: its dates, its target and its neighbors' targets. */
export type CompletionRemoval = RemovedCompletion & {
  trackerId: string;
  /** ISO 8601. */
  completedAt: string;
  timeKnown: boolean;
  completedOn: string;
  zone: string;
  /** ISO 8601: when the server first had it. Missing from tombstones made before it was kept. */
  createdAt?: string;
};

/**
 * A user's reminders on a tracker (ADR 0007). Written only under a lock on the tracker's row, in
 * the transaction that works out `fireAt` again (lib/reminders.ts).
 */
export const reminders = pgTable(
  'reminders',
  {
    homeId: uuid().notNull(),
    id: uuid().notNull(),
    trackerId: uuid().notNull(),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    kind: text().$type<ReminderKind>().notNull(),
    // `due`.
    daysBefore: integer(),
    time: text(),
    repeatDaily: boolean(),
    // `once`: the first three are one field.
    localAt: text(),
    timeZone: text(),
    setOn: date(),
    setAt: timestamp({ withTimezone: true }),
    /** With `snoozedFor`, one field. */
    snoozedUntil: timestamp({ withTimezone: true }),
    snoozedFor: date(),
    firedAt: timestamp({ withTimezone: true }),
    /** The instant the scheduler waits for. Server-only: never synced. */
    fireAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    primaryKey({ columns: [table.homeId, table.id] }),
    foreignKey({
      columns: [table.homeId, table.trackerId],
      foreignColumns: [trackers.homeId, trackers.id],
    }).onDelete('cascade'),
    index().on(table.homeId, table.trackerId),
    index().on(table.userId),
    index().on(table.fireAt).where(sql`fire_at IS NOT NULL`),
    // The fields of its kind, and none of the other's.
    check(
      'reminders_kind_fields',
      sql`CASE kind
        WHEN 'due' THEN days_before IS NOT NULL AND time IS NOT NULL AND repeat_daily IS NOT NULL
          AND local_at IS NULL AND time_zone IS NULL AND set_on IS NULL AND set_at IS NULL
          AND (snoozed_until IS NULL) = (snoozed_for IS NULL)
        WHEN 'once' THEN local_at IS NOT NULL AND time_zone IS NOT NULL AND set_on IS NOT NULL
          AND set_at IS NOT NULL AND days_before IS NULL AND time IS NULL
          AND repeat_daily IS NULL AND snoozed_for IS NULL
        ELSE false
      END`,
    ),
  ],
);

/**
 * A user's own settings, one row each, with the last write winning per field. Made by their first
 * write, so a user without one has the defaults, which the columns start as.
 */
export const userSettings = pgTable(
  'user_settings',
  {
    userId: text()
      .primaryKey()
      .references(() => user.id, { onDelete: 'cascade' }),
    showHomeFreshness: boolean().notNull().default(true),
    sound: boolean().notNull().default(true),
    snoozeMinutes: integer().$type<SnoozeMinutes>().notNull().default(30),
    /** Null uses the app's defaults. */
    reminderTimes: jsonb().$type<ReminderTimes>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [check('user_settings_snooze_minutes', sql`${table.snoozeMinutes} IN (15, 30, 60)`)],
);

// Push (ADR 0007). Server state of each user's own, never synced.

/** A browser that asked for notifications for one account. */
export const pushSubscriptions = pgTable(
  'push_subscriptions',
  {
    endpoint: text().notNull(),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    p256dh: text().notNull(),
    auth: text().notNull(),
    createdAt: createdAt(),
  },
  // One browser can be signed in to several accounts, and rings for each.
  (table) => [primaryKey({ columns: [table.endpoint, table.userId] }), index().on(table.userId)],
);

/**
 * The key pair that identifies this server to push services (VAPID). Made on first use and
 * kept here, so a restored backup still reaches the browsers subscribed under it.
 */
export const pushKeys = pgTable('push_keys', {
  id: text().primaryKey(),
  publicKey: text().notNull(),
  privateKey: text().notNull(),
  createdAt: createdAt(),
});
