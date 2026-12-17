// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// P1-1.2 (SPEC-petcare-003 5.9.1): one AppShell tree. A matchMedia flip keeps an input under the
// routed page mounted (same node, same value); the slot order is the spec's.
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to }: { children: ReactNode; to: string }) => <a href={to}>{children}</a>,
  Outlet: () => <input aria-label="typed" />,
  useLocation: () => ({ pathname: '/' }),
}));
vi.mock('../Sidebar', () => ({ Sidebar: () => <aside id="sidebar" /> }));
vi.mock('../../sync/SyncIndicator', () => ({ SyncIndicator: () => null }));
vi.mock('../../log/LogSheet', () => ({ LogSheet: () => <div id="logsheet" /> }));
vi.mock('../../log/log-sheet', () => ({ useLogSheet: () => ({ open: vi.fn() }) }));
vi.mock('../ToastHost', () => ({ ToastHost: () => <div id="toasts" /> }));
vi.mock('../UpdateBanner', () => ({ UpdateBanner: () => <div id="update" /> }));
vi.mock('../../shared/form-stack/ResumeNotice', () => ({
  ResumeNotice: () => <div id="resume" />,
}));
vi.mock('../DemoBanner', () => ({ DemoBanner: () => <div id="demo" /> }));
vi.mock('../InstallPrompt', () => ({ InstallPrompt: () => <div id="install" /> }));
vi.mock('../../shared/permissions', () => ({ useCan: () => true }));
vi.mock('../../sync/use-rejected-toast', () => ({ useRejectedToast: () => undefined }));
vi.mock('../../shared/pet-flags', () => ({ useEmergencySummaryPoll: () => undefined }));
const demo = { on: false };
vi.mock('../../shared/demo', () => ({ useDemo: () => demo.on }));

import { AppShell } from '../AppShell';

let wide = false;
const listeners = new Set<() => void>();
beforeEach(() => {
  wide = false;
  demo.on = false;
  listeners.clear();
  localStorage.clear();
  vi.stubGlobal('matchMedia', () => ({
    get matches() {
      return wide;
    },
    addEventListener: (_: string, fn: () => void) => listeners.add(fn),
    removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
  }));
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => setTimeout(() => fn(0), 0));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const flip = (to: boolean) =>
  act(() => {
    wide = to;
    listeners.forEach((fn) => fn());
  });

describe('AppShell', () => {
  it('renders the resume notice beside the update banner, then the install invitation, above the routed page (SPEC-petcare-004 5.7.5, INC-petcare-003 Q-G)', () => {
    const { container } = render(<AppShell />);
    const main = container.querySelector('main#content') as HTMLElement;
    expect(Array.from(main.children).map((c) => c.id || c.tagName.toLowerCase())).toEqual([
      'update',
      'resume',
      'install',
      'input',
    ]);
  });

  it('keeps an input under Outlet mounted (same node, same value) across a matchMedia flip', () => {
    render(<AppShell />);
    const input = screen.getByLabelText('typed') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'kept' } });
    flip(true);
    expect(document.querySelector('.app')?.getAttribute('data-sidebar')).not.toBeNull();
    expect(screen.getByLabelText('typed')).toBe(input);
    expect(input.value).toBe('kept');
    flip(false);
    expect(document.querySelector('.app')?.hasAttribute('data-sidebar')).toBe(false);
    expect(screen.getByLabelText('typed')).toBe(input);
    expect(input.value).toBe('kept');
  });

  it('renders main#content.main at every width, in the slot order of 5.9.1', () => {
    demo.on = true;
    const { container } = render(<AppShell />);
    const app = container.querySelector('.app') as HTMLElement;
    const kids = (el: Element) => Array.from(el.children).map((c) => c.id || c.className);
    expect(kids(app)).toEqual(['skip', 'demo', 'shell', 'logsheet', 'toasts']);
    expect(kids(app.querySelector('.shell') as HTMLElement)).toEqual(['chrome', 'content']);
    expect(app.querySelector('main#content.main')).not.toBeNull();
    flip(true);
    expect(kids(app)).toEqual(['skip', 'shell', 'logsheet', 'toasts']);
    expect(kids(app.querySelector('.shell') as HTMLElement)).toEqual([
      'sidebar',
      'demo',
      'content',
    ]);
    expect(app.querySelector('main#content.main')).not.toBeNull();
  });
});
