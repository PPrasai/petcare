// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoredRecord } from '../../../application/ports/record-store';

const files = vi.hoisted(() => ({
  open: vi.fn(),
  release: vi.fn(),
}));
vi.mock('../../shared/services-context', () => ({ useServices: () => ({ files }) }));
vi.mock('../../shared/permissions', () => ({
  useCan: () => false,
  useCanDelete: () => () => false,
  useHouseholdId: () => 'h',
}));
vi.mock('../../shared/removal', () => ({ useRemoval: () => vi.fn() }));
vi.mock('../../files/FileViewButton', () => ({
  useFileViewer: () => ({ open: vi.fn(), dialog: null }),
  FileViewButton: () => null,
}));

import { setPaneGesture } from '../../shared/pane-gesture';
import { PhotoTile } from '../DocumentsPanel';

let observers: Array<(entries: Array<{ isIntersecting: boolean }>) => void> = [];

const doc = { id: 'd1', data: { title: 'Photo', fileId: 'f1' } } as unknown as StoredRecord;

describe('PhotoTile under a swipe (R2 N-3)', () => {
  beforeEach(() => {
    observers = [];
    files.open.mockReset().mockResolvedValue({ url: 'blob:one' });
    files.release.mockReset();
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(cb: (entries: Array<{ isIntersecting: boolean }>) => void) {
          observers.push(cb);
        }
        observe() {}
        disconnect() {}
      },
    );
  });
  afterEach(() => {
    cleanup();
    setPaneGesture(false);
    vi.unstubAllGlobals();
  });

  const intersect = async () => {
    await act(async () => {
      observers.at(-1)?.([{ isIntersecting: true }]);
      await Promise.resolve();
    });
  };

  it('loads the picture at once when no gesture is live', async () => {
    const view = render(<PhotoTile doc={doc} onEdit={vi.fn()} />);
    await intersect();
    expect(view.container.querySelector('img')?.getAttribute('src')).toBe('blob:one');
  });

  it('a tile that comes into view mid-gesture keeps its URL and sets it only at rest', async () => {
    const view = render(<PhotoTile doc={doc} onEdit={vi.fn()} />);
    setPaneGesture(true);
    await intersect();
    expect(files.open).toHaveBeenCalled();
    expect(view.container.querySelector('img')).toBeNull();
    act(() => setPaneGesture(false));
    expect(view.container.querySelector('img')?.getAttribute('src')).toBe('blob:one');
  });

  it('releases the held URL when the tile goes away before the gesture ends', async () => {
    const view = render(<PhotoTile doc={doc} onEdit={vi.fn()} />);
    setPaneGesture(true);
    await intersect();
    view.unmount();
    expect(files.release).toHaveBeenCalledWith('blob:one');
    act(() => setPaneGesture(false));
  });
});
