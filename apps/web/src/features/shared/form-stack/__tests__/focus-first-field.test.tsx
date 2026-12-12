// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const router = vi.hoisted(() => ({
  navigate: vi.fn(() => Promise.resolve()),
  history: { push: vi.fn(), back: vi.fn(), flush: vi.fn() },
  state: { location: { pathname: '/pets/p1', searchStr: '', href: '/pets/p1' } },
}));
vi.mock('@tanstack/react-router', () => ({
  useRouter: () => router,
  useLocation: ({ select }: { select: (l: unknown) => unknown }) => select(router.state.location),
}));

import { useFormStackStore } from '../../../../state/form-stack';
import type { StackEntry } from '../../../../state/form-stack';
import { SegmentedControl } from '../../../../ui';
import { FormStackHost } from '../FormStackHost';
import { registerKind, resetKinds } from '../kinds';

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
  };
});

const OPTIONS = [
  { value: '', label: 'Not set' },
  { value: 'mild', label: 'Mild' },
  { value: 'severe', label: 'Severe' },
];

const RENAMED = [
  { value: '', label: 'Unknown' },
  { value: 'mild', label: 'Mild' },
];

/** A body: a filled name, a segmented Kind, a segmented Severity, then an empty text field. */
function Body({ entry }: { entry: StackEntry }): ReactNode {
  const { kind, severity } = entry.draft as Record<string, string>;
  return (
    <div>
      <input aria-label="Name" defaultValue="Rex" />
      <SegmentedControl label="Kind" options={OPTIONS} value={kind ?? ''} onChange={() => {}} />
      <SegmentedControl
        label="Severity"
        options={OPTIONS}
        value={severity ?? ''}
        onChange={() => {}}
      />
      <SegmentedControl
        label="Grade"
        options={RENAMED}
        value={(entry.draft as Record<string, string>).grade ?? ''}
        onChange={() => {}}
      />
      <input aria-label="Note" defaultValue="" />
    </div>
  );
}

const open = (draft: Record<string, string>) =>
  act(() => void useFormStackStore.getState().open('contact', {}, { draft }));

beforeEach(() => registerKind('contact', Body));
afterEach(() => {
  cleanup();
  useFormStackStore.getState().clear();
  resetKinds();
});

describe('opening a level focuses its first empty field (UQ-10, S3-4)', () => {
  it('a segmented group with nothing chosen takes focus on its first button', async () => {
    render(<FormStackHost />);
    open({ kind: 'mild' });
    const first = (await screen.findByRole('group', { name: 'Severity' })).querySelector('button');
    await waitFor(() => expect(document.activeElement).toBe(first));
  });

  it('a filled group is skipped, and the "Other" button of an unknown value counts as filled', async () => {
    render(<FormStackHost />);
    open({ kind: 'mild', severity: 'strange', grade: 'mild' });
    const note = await screen.findByLabelText('Note');
    await waitFor(() => expect(document.activeElement).toBe(note));
  });

  it('a not-set option with another label still counts as empty (data, not copy)', async () => {
    render(<FormStackHost />);
    open({ kind: 'mild', severity: 'mild' });
    const first = (await screen.findByRole('group', { name: 'Grade' })).querySelector('button');
    await waitFor(() => expect(document.activeElement).toBe(first));
  });
});
