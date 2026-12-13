import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ userId: 'ada' as string | null }));
vi.mock('./auth', () => ({
  getSignedInUser: () => (mocks.userId ? { id: mocks.userId } : null),
}));
const { clearNoteDrafts, readNoteDraft, storeNoteDraft, useNoteDraft } = await import(
  './noteDrafts'
);

const draft = { document: [{ type: 'paragraph' }], base: null, editorKey: 'one' };

beforeEach(() => {
  localStorage.clear();
  mocks.userId = 'ada';
});

describe('notes drafts', () => {
  it('are kept per account and tracker until they are forgotten', () => {
    storeNoteDraft('t1', draft);
    expect(readNoteDraft('t1')).toEqual(draft);
    expect(readNoteDraft('t2')).toBeNull();
    mocks.userId = 'bob';
    expect(readNoteDraft('t1')).toBeNull();
    mocks.userId = 'ada';
    storeNoteDraft('t1', null);
    expect(readNoteDraft('t1')).toBeNull();
  });

  it('read nothing from what is not a draft', () => {
    localStorage.setItem('bounce-notes-draft:ada:t1', '{"document":"text"}');
    expect(readNoteDraft('t1')).toBeNull();
    localStorage.setItem('bounce-notes-draft:ada:t1', '{');
    expect(readNoteDraft('t1')).toBeNull();
  });

  it('are followed as they change, and as an account’s are cleared', () => {
    const { result } = renderHook(() => useNoteDraft('t1'));
    expect(result.current).toBeNull();
    act(() => storeNoteDraft('t1', draft));
    expect(result.current).toEqual(draft);
    act(() => clearNoteDrafts('ada'));
    expect(result.current).toBeNull();
  });
});
