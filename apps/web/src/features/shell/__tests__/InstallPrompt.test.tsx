// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { useFormStackStore } from '../../../state/form-stack';
import { useUpdateStore } from '../../../state/update-store';

// AC-265 (F-20): the one-notice-at-a-time rule and the banner's behaviour. The install store and the
// platform helpers are replaced; their own rows are in install-store.test.ts and platform.test.ts.
const h = vi.hoisted(() => ({
  pathname: '/',
  apple: false,
  store: { due: false, installed: false, canPrompt: false },
  recordOpen: vi.fn(),
  answer: vi.fn(),
  promptInstall: vi.fn(),
}));

vi.mock('@tanstack/react-router', () => ({
  useLocation: () => ({ pathname: h.pathname }),
}));
vi.mock('../../../lib/platform', () => ({
  isApple: () => h.apple,
  isPhoneOrTablet: () => true,
  isStandalone: () => false,
}));
vi.mock('../../../state/install-store', () => {
  const state = () => ({
    ...h.store,
    recordOpen: h.recordOpen,
    answer: h.answer,
    promptInstall: h.promptInstall,
  });
  const useInstallStore = Object.assign(<T,>(select: (s: unknown) => T): T => select(state()), {
    getState: state,
  });
  return { useInstallStore };
});

import { InstallPrompt, resetInstallNoticeLatch } from '../InstallPrompt';

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
});

beforeEach(() => {
  h.pathname = '/';
  h.apple = false;
  h.store = { due: true, installed: false, canPrompt: false };
  h.recordOpen.mockReset();
  h.answer.mockReset();
  h.promptInstall.mockReset();
  useUpdateStore.setState({ updateReady: false });
  useFormStackStore.setState({ pending: null, entries: [] });
  resetInstallNoticeLatch();
});
afterEach(cleanup);

const region = () => screen.queryByRole('region', { name: 'Install PetCare' });
const install = async () => {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Install' }));
  });
};

describe('InstallPrompt', () => {
  it('records one opening on mount', () => {
    h.store.due = false;
    render(<InstallPrompt />);
    expect(h.recordOpen).toHaveBeenCalledTimes(1);
  });

  it('shows the invitation on Home when due, labelled by its title', () => {
    render(<InstallPrompt />);
    expect(region()).not.toBeNull();
    expect(
      screen.getByText('Add it to your home screen. It opens like an app and works offline.'),
    ).not.toBeNull();
    for (const name of ['Install', 'Not now', "Don't ask again"])
      expect(screen.getByRole('button', { name })).not.toBeNull();
  });

  it('shows nothing when not due, or off Home', () => {
    h.store.due = false;
    const { unmount } = render(<InstallPrompt />);
    expect(region()).toBeNull();
    unmount();
    h.store.due = true;
    h.pathname = '/settings';
    render(<InstallPrompt />);
    expect(region()).toBeNull();
  });

  it('gives way to the update banner, and stays hidden for the rest of the load', () => {
    useUpdateStore.setState({ updateReady: true });
    render(<InstallPrompt />);
    expect(region()).toBeNull();
    act(() => useUpdateStore.setState({ updateReady: false }));
    expect(region()).toBeNull();
  });

  it('gives way to the unsaved-form notice, and stays hidden for the rest of the load', () => {
    useFormStackStore.setState({ pending: { path: '/', entries: [] }, entries: [] });
    render(<InstallPrompt />);
    expect(region()).toBeNull();
    act(() => useFormStackStore.setState({ pending: null }));
    expect(region()).toBeNull();
  });

  it('shows again on a new load once the notice is gone', () => {
    useUpdateStore.setState({ updateReady: true });
    const { unmount } = render(<InstallPrompt />);
    unmount();
    useUpdateStore.setState({ updateReady: false });
    resetInstallNoticeLatch(); // a new page load starts with a clean latch
    render(<InstallPrompt />);
    expect(region()).not.toBeNull();
  });

  it("Not now and Don't ask again answer the store and move focus to the screen", () => {
    const content = document.createElement('main');
    content.id = 'content';
    content.innerHTML = '<h1>Home</h1>';
    document.body.append(content);
    render(<InstallPrompt />, { container: content.appendChild(document.createElement('div')) });
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(h.answer).toHaveBeenCalledWith('notNow');
    expect(document.activeElement?.tagName).toBe('H1');
    (document.activeElement as HTMLElement).blur();
    fireEvent.click(screen.getByRole('button', { name: "Don't ask again" }));
    expect(h.answer).toHaveBeenCalledWith('never');
    expect(document.activeElement?.tagName).toBe('H1');
    content.remove();
  });

  it('Install opens the browser dialog, and the store alone records its outcome', async () => {
    // promptInstall() answers 'dismissed' (Not now) or 'installed' itself (install-store.test.ts);
    // the banner must not record it a second time.
    h.promptInstall.mockResolvedValueOnce('dismissed');
    render(<InstallPrompt />);
    await install();
    expect(h.promptInstall).toHaveBeenCalledTimes(1);
    expect(h.answer).not.toHaveBeenCalled();
    expect((document.querySelector('dialog') as HTMLDialogElement).hasAttribute('open')).toBe(
      false,
    );
    h.promptInstall.mockResolvedValueOnce('accepted');
    await install();
    expect(h.promptInstall).toHaveBeenCalledTimes(2);
    expect(h.answer).not.toHaveBeenCalled();
  });

  it('after the browser dialog, accepted or dismissed, focus moves to the screen (F-07)', async () => {
    const content = document.createElement('main');
    content.id = 'content';
    content.innerHTML = '<h1>Home</h1>';
    document.body.append(content);
    for (const outcome of ['accepted', 'dismissed'] as const) {
      h.promptInstall.mockResolvedValueOnce(outcome);
      const view = render(<InstallPrompt />, {
        container: content.appendChild(document.createElement('div')),
      });
      await install();
      expect(document.activeElement?.tagName, outcome).toBe('H1');
      (document.activeElement as HTMLElement).blur();
      view.unmount();
    }
    content.remove();
  });

  it('numbers the how-to steps on screen and keeps the list role (F-02)', async () => {
    h.promptInstall.mockResolvedValueOnce('none');
    render(<InstallPrompt />);
    await install();
    const list = document.querySelector('dialog ol') as HTMLOListElement;
    expect(list.getAttribute('role')).toBe('list');
    const numbers = [...list.querySelectorAll(':scope > li > i[aria-hidden="true"]')].map(
      (i) => i.textContent,
    );
    expect(numbers).toEqual(['1', '2', '3']);
  });

  it('Install with no browser event opens the how-to card and answers nothing', async () => {
    h.promptInstall.mockResolvedValueOnce('none');
    render(<InstallPrompt />);
    await install();
    expect(h.answer).not.toHaveBeenCalled();
    const card = document.querySelector('dialog') as HTMLDialogElement;
    expect(card.hasAttribute('open')).toBe(true);
    expect(card.querySelector('h2')?.textContent).toBe('Install PetCare');
    const steps = card.querySelectorAll('ol > li');
    expect(steps).toHaveLength(3);
    expect(steps[1]?.textContent).toContain('Tap Install app or Add to Home screen.');
    expect(card.querySelectorAll('[aria-hidden="true"] svg').length).toBeGreaterThanOrEqual(3);
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(card.hasAttribute('open')).toBe(false);
    expect(region()).not.toBeNull();
  });

  it('shows the Apple steps on an Apple device', async () => {
    h.apple = true;
    h.promptInstall.mockResolvedValueOnce('none');
    render(<InstallPrompt />);
    await install();
    const card = document.querySelector('dialog') as HTMLDialogElement;
    expect(card.querySelector('h2')?.textContent).toBe('Add PetCare to your Home Screen');
    expect(card.querySelectorAll('ol > li')[0]?.textContent).toContain(
      "Tap the Share button. If you don't see it, tap ⋯ first.",
    );
    // F-19: step 1's picture shows both buttons it names, Share and ⋯.
    expect(card.querySelectorAll('ol > li:first-child .pic svg')).toHaveLength(2);
  });
});
