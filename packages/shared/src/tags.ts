import { z } from 'zod';
import { type Color, colorSchema } from './colors';
import { comparePositions, positionSchema } from './position';
import { idSchema, timestampSchema } from './sync';
import { shortTextSchema } from './text';

export const TAG_ICONS = [
  'tag',
  'briefcase',
  'house',
  'heart',
  'book-open',
  'graduation-cap',
  'lightbulb',
  'plane',
  'map-pin',
  'globe',
  'car',
  'bike',
  'train',
  'utensils',
  'cooking-pot',
  'coffee',
  'shopping-cart',
  'gift',
  'wallet',
  'landmark',
  'chart-no-axes-combined',
  'code',
  'laptop',
  'smartphone',
  'camera',
  'image',
  'music',
  'film',
  'gamepad-2',
  'palette',
  'paintbrush',
  'pen',
  'notebook',
  'calendar',
  'clock',
  'check',
  'list-todo',
  'target',
  'flag',
  'star',
  'sparkles',
  'rocket',
  'flask-conical',
  'wrench',
  'hammer',
  'key-round',
  'shield',
  'stethoscope',
  'pill',
  'dumbbell',
  'footprints',
  'leaf',
  'flower-2',
  'trees',
  'sun',
  'moon',
  'cloud',
  'paw-print',
  'baby',
  'users',
  'message-circle',
  'mail',
  'archive',
  'folder',
  'building-2',
  'bath',
  'bed',
  'sofa',
  'spray-can',
  'brush',
  'washing-machine',
  'shirt',
  'refrigerator',
  'trash-2',
  'recycle',
  'droplets',
  'plug',
  'thermometer',
  'flame',
  'receipt',
  'file-text',
] as const;

export type TagIconName = (typeof TAG_ICONS)[number];
export type TagColor = Color;

export const tagSchema = z.object({
  /** UUIDv7 made on the device. */
  id: idSchema,
  name: shortTextSchema(100),
  parentId: idSchema.nullable(),
  icon: z.enum(TAG_ICONS).nullable(),
  color: colorSchema.nullable(),
  position: positionSchema.nullable(),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});
export type Tag = z.infer<typeof tagSchema>;

const fields = tagSchema.omit({ createdAt: true, updatedAt: true });
export const createTagSchema = fields
  .extend({
    parentId: fields.shape.parentId.default(null),
    icon: fields.shape.icon.default(null),
    color: fields.shape.color.default(null),
    position: fields.shape.position.default(null),
  })
  .refine(
    (tag) => tag.parentId === null || (tag.color === null && tag.icon === null),
    'Only top-level tags can have an icon or color',
  );
export type CreateTag = z.infer<typeof createTagSchema>;

/** Only the fields that changed, which apply in the order they reach the server (ADR 0004). */
export const updateTagSchema = fields
  .omit({ id: true })
  .partial()
  .strict()
  .refine((changes) => Object.keys(changes).length > 0, 'Nothing to change');
export type UpdateTag = z.infer<typeof updateTagSchema>;

/** That a tracker has a tag. The two ids are its key, and it is added and removed whole. */
export const trackerTagSchema = z.object({ trackerId: idSchema, tagId: idSchema });
export type TrackerTag = z.infer<typeof trackerTagSchema>;

/** A tracker's tag is added under the tracker, whose id is in the path. */
export const addTrackerTagSchema = trackerTagSchema.pick({ tagId: true });
export type AddTrackerTag = z.infer<typeof addTrackerTagSchema>;

export function compareTags(a: Tag, b: Tag) {
  if (a.position && b.position) {
    const order = comparePositions(a.position, b.position);
    if (order) return order;
  } else if (a.position || b.position) {
    return a.position ? -1 : 1;
  }
  return a.name.localeCompare(b.name) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

export const TAG_COLOR_CONFLICT = 'That color is already linked to another tag';

/** The same validation runs optimistically and under the home’s tree lock. */
export function tagWriteIssue(candidate: CreateTag, tags: readonly CreateTag[]): string | null {
  if (candidate.parentId !== null) {
    if (!tags.some((tag) => tag.id === candidate.parentId)) return 'Parent tag not in this home';
    if (tagSubtreeIds(tags, candidate.id).has(candidate.parentId))
      return 'A tag cannot be moved into its own branch';
    if (candidate.color !== null || candidate.icon !== null)
      return 'Only top-level tags can have an icon or color';
  }
  if (
    candidate.color !== null &&
    tags.some((tag) => tag.id !== candidate.id && tag.color === candidate.color)
  )
    return TAG_COLOR_CONFLICT;
  return null;
}

/** Iterative and defensive: very deep trees and a partial sync never recurse forever. */
export function tagPath<T extends Pick<Tag, 'id' | 'parentId'>>(
  tags: readonly T[],
  id: string,
): T[] {
  const byId = new Map(tags.map((tag) => [tag.id, tag]));
  const seen = new Set<string>();
  const path: T[] = [];
  let current = byId.get(id);
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    path.push(current);
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  return path.reverse();
}

export function tagSubtreeIds(
  tags: readonly Pick<Tag, 'id' | 'parentId'>[],
  id: string,
): Set<string> {
  const children = new Map<string, string[]>();
  for (const tag of tags) {
    if (!tag.parentId) continue;
    const siblings = children.get(tag.parentId) ?? [];
    siblings.push(tag.id);
    children.set(tag.parentId, siblings);
  }
  const found = new Set<string>();
  const pending = [id];
  while (pending.length) {
    const next = pending.pop();
    if (!next || found.has(next)) continue;
    found.add(next);
    for (const child of children.get(next) ?? []) pending.push(child);
  }
  return found;
}

export function tagTree(tags: readonly Tag[]): { tag: Tag; depth: number }[] {
  const children = new Map<string | null, Tag[]>();
  for (const tag of tags) {
    const siblings = children.get(tag.parentId) ?? [];
    siblings.push(tag);
    children.set(tag.parentId, siblings);
  }
  for (const siblings of children.values()) siblings.sort(compareTags);
  const present = new Set(tags.map((tag) => tag.id));
  const roots = tags
    .filter((tag) => tag.parentId === null || !present.has(tag.parentId))
    .sort(compareTags);
  const pending = [...roots].reverse().map((tag) => ({ tag, depth: 0 }));
  const rows: { tag: Tag; depth: number }[] = [];
  const seen = new Set<string>();
  while (pending.length) {
    const row = pending.pop();
    if (!row || seen.has(row.tag.id)) continue;
    seen.add(row.tag.id);
    rows.push(row);
    const branch = children.get(row.tag.id) ?? [];
    for (let i = branch.length - 1; i >= 0; i--)
      pending.push({ tag: branch[i]!, depth: row.depth + 1 });
  }
  return rows;
}

/** Null during partial sync, on a corrupt cycle, or when the root has no color. */
export function trackerTagColor(
  tracker: { primaryTagId: string | null },
  tags: readonly Tag[],
): Color | null {
  if (!tracker.primaryTagId) return null;
  const path = tagPath(tags, tracker.primaryTagId);
  const root = path[0];
  return root?.parentId === null ? root.color : null;
}
