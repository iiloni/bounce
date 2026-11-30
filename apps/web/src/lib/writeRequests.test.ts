import { expect, it } from 'vitest';
import { categoryCreateRequest, categoryUpdateRequest, homeUpdateRequest } from './writeRequests';

const category = {
  id: '019bd4c0-0000-7000-8000-000000000001',
  name: 'Kitchen',
  icon: null,
  color: null,
  position: 'a0',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

it('creates a category without the times the device stamped', () => {
  const { createdAt, updatedAt, ...request } = category;
  expect(categoryCreateRequest(category)).toEqual(request);
});

it('updates only the fields that changed, so another device’s edit to the rest stands', () => {
  expect(categoryUpdateRequest({ name: 'Bathroom' })).toEqual({ name: 'Bathroom' });
  expect(categoryUpdateRequest({ color: null, icon: undefined })).toEqual({ color: null });
  expect(homeUpdateRequest({ timeZone: 'Asia/Tokyo' })).toEqual({ timeZone: 'Asia/Tokyo' });
});

it('leaves out what the server does not take, and sends nothing when that is all', () => {
  expect(categoryUpdateRequest({ name: 'Bathroom', updatedAt: 'x', oldField: 1 })).toEqual({
    name: 'Bathroom',
  });
  expect(categoryUpdateRequest({ updatedAt: 'x' })).toBeNull();
  expect(homeUpdateRequest({ updatedAt: 'x' })).toBeNull();
});

it('never names a home', () => {
  const homeId = '019bd4c0-0000-7000-8000-000000000002';
  expect(categoryCreateRequest({ ...category, homeId })).not.toHaveProperty('homeId');
  expect(categoryUpdateRequest({ name: 'Bathroom', homeId })).toEqual({ name: 'Bathroom' });
});
