import { describe, expect, it } from 'vitest';
import { addTrackerTagSchema, createTagSchema, trackerTagSchema, updateTagSchema } from './tags';

const tag = { id: '01980000-0000-7000-8000-000000000001', name: 'Upstairs' };

it('trims tag names, and takes out what Postgres cannot store', () => {
  expect(createTagSchema.parse({ ...tag, name: ' Up\u0000stairs ' })).toEqual(tag);
  for (const name of ['', ' \u0000 ', 'x'.repeat(101), null]) {
    expect(createTagSchema.safeParse({ ...tag, name }).success).toBe(false);
  }
});

it('updates nothing but the name', () => {
  expect(updateTagSchema.parse({ name: ' Garden ' })).toEqual({ name: 'Garden' });
  for (const changes of [{}, { id: tag.id }, { homeId: tag.id }, { name: 'Fine', id: tag.id }]) {
    expect(updateTagSchema.safeParse(changes).success).toBe(false);
  }
});

describe('ids', () => {
  it('are in lower case, as Postgres prints them', () => {
    const id = '01980000-ABCD-7000-8000-00000000000F';
    expect(createTagSchema.parse({ ...tag, id }).id).toBe(id.toLowerCase());
    expect(addTrackerTagSchema.parse({ tagId: id })).toEqual({ tagId: id.toLowerCase() });
    expect(trackerTagSchema.parse({ tagId: id, trackerId: id }).trackerId).toBe(id.toLowerCase());
  });

  it.each(['', 'upstairs', '01980000-0000-7000-8000', 1, null])('refuse %j', (id) => {
    expect(createTagSchema.safeParse({ ...tag, id }).success).toBe(false);
  });
});
