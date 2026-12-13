// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import type { FocusEvent } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { usePageWindow } from '../use-page-window';

describe('usePageWindow onFocusRows (F-32)', () => {
  it('treats the last row that is not leaving as the end of the list', async () => {
    const read = vi.fn((pages: number) =>
      Promise.resolve({ rows: ['x'], total: 40, hasMore: pages < 2 }),
    );
    const { result } = renderHook(() =>
      usePageWindow({ read, active: true, pages: 1, onPages: () => undefined, version: 0 }),
    );
    await waitFor(() => expect(result.current.loaded).toBe(true));
    const ul = document.createElement('ul');
    ul.innerHTML = '<li id="a"></li><li id="b"></li><li id="c" class="leaving"></li>';
    const focus = (id: string) =>
      ({
        currentTarget: ul,
        target: ul.querySelector(`#${id}`),
      }) as unknown as FocusEvent<HTMLElement>;
    act(() => result.current.onFocusRows(focus('a')));
    expect(read).toHaveBeenCalledTimes(1);
    act(() => result.current.onFocusRows(focus('c')));
    expect(read).toHaveBeenCalledTimes(1);
    act(() => result.current.onFocusRows(focus('b')));
    await waitFor(() => expect(read).toHaveBeenCalledWith(2));
  });
});
