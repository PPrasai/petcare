// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// INC-petcare-003 Q-D: the Settings row. The install store and the platform helpers are replaced;
// their own rows are in install-store.test.ts and platform.test.ts.
const h = vi.hoisted(() => ({
  store: { due: false, installed: false, canPrompt: false },
  answer: vi.fn(),
  promptInstall: vi.fn(),
}));

vi.mock('../../../lib/platform', () => ({
  isApple: () => false,
  isPhoneOrTablet: () => true,
  isStandalone: () => false,
}));
vi.mock('../../../state/install-store', () => {
  const state = () => ({ ...h.store, answer: h.answer, promptInstall: h.promptInstall });
  const useInstallStore = Object.assign(<T,>(select: (s: unknown) => T): T => select(state()), {
    getState: state,
  });
  return { useInstallStore };
});

import { InstallRow } from '../InstallRow';

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
});

let content: HTMLElement;
beforeEach(() => {
  h.store = { due: false, installed: false, canPrompt: false };
  h.answer.mockReset();
  h.promptInstall.mockReset();
  content = document.createElement('main');
  content.id = 'content';
  content.innerHTML = '<h1>Settings</h1>';
  document.body.append(content);
});
afterEach(() => {
  cleanup();
  content.remove();
});

const renderRow = () =>
  render(<InstallRow />, { container: content.appendChild(document.createElement('div')) });
const tapInstall = async () => {
  const button = screen.getByRole('button', { name: 'Install' });
  button.focus();
  await act(async () => {
    fireEvent.click(button);
  });
};

describe('InstallRow', () => {
  it('is hidden once the app is installed', () => {
    h.store.installed = true;
    renderRow();
    expect(screen.queryByRole('button', { name: 'Install' })).toBeNull();
  });

  it('accepted in the browser dialog: focus moves to the screen, and the store alone records it (F-03)', async () => {
    h.promptInstall.mockResolvedValueOnce('accepted');
    renderRow();
    await tapInstall();
    expect(h.promptInstall).toHaveBeenCalledTimes(1);
    expect(h.answer).not.toHaveBeenCalled();
    expect(document.activeElement?.tagName).toBe('H1');
  });

  it('dismissed: focus stays on Install, no card opens', async () => {
    h.promptInstall.mockResolvedValueOnce('dismissed');
    renderRow();
    await tapInstall();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Install' }));
    expect(document.querySelector('dialog')?.hasAttribute('open')).toBe(false);
  });

  it('no browser event: the how-to card opens', async () => {
    h.promptInstall.mockResolvedValueOnce('none');
    renderRow();
    await tapInstall();
    expect(document.querySelector('dialog')?.hasAttribute('open')).toBe(true);
  });
});
