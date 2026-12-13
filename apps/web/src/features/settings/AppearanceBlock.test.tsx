// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PREFERENCES } from '@petcare/domain';
import type { Preferences } from '@petcare/domain';
import { AccountError } from '../../application/ports/account-api';
import type { Services } from '../../application/services';
import { useSessionStore } from '../../state/session';
import { useUiPreferences } from '../../state/ui-preferences';
import { ServicesProvider } from '../shared/services-context';
import { AppearanceBlock } from './AppearanceBlock';
import { PreferencesPanel } from './PreferencesPanel';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const savePreferences = vi.fn<(p: Preferences, sets?: readonly string[]) => Promise<unknown>>(() =>
  Promise.resolve({ pending: false }),
);
const services = { account: { savePreferences } } as unknown as Services;

const saved: Preferences = { ...DEFAULT_PREFERENCES, weightUnit: 'lb', theme: 'time' };

function setup(
  theme: Preferences['theme'],
  resolved: 'light' | 'dawn' | 'dusk' | 'dark' = 'light',
) {
  useSessionStore
    .getState()
    .setSignedIn(
      { id: 'u1', name: 'Alex', email: 'a@example.test' },
      [{ id: 'h1', name: 'Home', role: 'owner' }],
      { ...saved, theme },
    );
  useUiPreferences.setState({ theme, resolved });
}

const mount = (ui = <AppearanceBlock />) =>
  render(<ServicesProvider value={services}>{ui}</ServicesProvider>);

const group = (name: string) => screen.getByRole('group', { name });
const btn = (g: string, name: string): HTMLButtonElement => {
  const found = Array.from(group(g).querySelectorAll('button')).find((b) => b.textContent === name);
  if (!found) throw new Error(`no ${name} button in ${g}`);
  return found;
};

beforeEach(() => {
  savePreferences.mockClear();
  savePreferences.mockImplementation(() => Promise.resolve({ pending: false }));
});

describe('AppearanceBlock', () => {
  it('pressed follows the device mode: Time of day, Match my device, Choose with its look', () => {
    setup('time');
    const { unmount } = mount();
    expect(btn('Theme', 'Time of day').getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByRole('group', { name: 'Look' })).toBeNull();
    unmount();
    setup('system');
    const second = mount();
    expect(btn('Theme', 'Match my device').getAttribute('aria-pressed')).toBe('true');
    second.unmount();
    setup('dusk', 'dusk');
    mount();
    expect(btn('Theme', 'Choose').getAttribute('aria-pressed')).toBe('true');
    expect(btn('Look', 'Dusk').getAttribute('aria-pressed')).toBe('true');
    expect(group('Look').querySelectorAll('button')).toHaveLength(4);
  });

  it('a tap on a pressed option does nothing', () => {
    setup('time');
    mount();
    fireEvent.click(btn('Theme', 'Time of day'));
    expect(savePreferences).not.toHaveBeenCalled();
  });

  it('Choose saves the look now showing, so the colour does not change', async () => {
    setup('time', 'dusk');
    mount();
    fireEvent.click(btn('Theme', 'Choose'));
    await waitFor(() => expect(savePreferences).toHaveBeenCalledTimes(1));
    expect(savePreferences).toHaveBeenCalledWith({ ...saved, theme: 'dusk' }, ['theme']);
  });

  it('a tap saves from the session saved preferences, never the form draft', async () => {
    setup('dusk', 'dusk');
    mount(<PreferencesPanel />);
    fireEvent.click(screen.getByRole('button', { name: 'Kilograms (kg)' }));
    fireEvent.click(btn('Look', 'Dark'));
    await waitFor(() => expect(savePreferences).toHaveBeenCalledTimes(1));
    expect(savePreferences).toHaveBeenCalledWith({ ...saved, theme: 'dark' }, ['theme']);
  });

  it('Save preferences sends the draft with the saved theme', async () => {
    setup('dusk', 'dusk');
    mount(<PreferencesPanel />);
    fireEvent.click(screen.getByRole('button', { name: 'Kilograms (kg)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save preferences' }));
    await waitFor(() => expect(savePreferences).toHaveBeenCalledTimes(1));
    expect(savePreferences).toHaveBeenCalledWith({ ...saved, weightUnit: 'kg', theme: 'dusk' }, []);
  });

  it('the hint: Time of day names the next change, Match my device the device, Choose none', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 12, 18, 0));
    setup('time', 'dusk');
    const first = mount();
    expect(group('Theme').getAttribute('aria-describedby')).toBeTruthy();
    expect(document.body.textContent).toContain('Now Dusk. Dark from 20:00.');
    first.unmount();
    setup('system', 'dark');
    const second = mount();
    expect(document.body.textContent).toContain('Now Dark, from your device.');
    second.unmount();
    setup('dark', 'dark');
    mount();
    expect(group('Theme').hasAttribute('aria-describedby')).toBe(false);
    expect(document.body.textContent).not.toContain('Now ');
  });

  it('shows the pending line under the block', () => {
    setup('time');
    useSessionStore.getState().setPreferencesPending(true);
    mount();
    expect(screen.getByText('Saved on this device. Will sync when online.')).toBeTruthy();
    act(() => useSessionStore.getState().setPreferencesPending(false));
  });
});

describe('T3-4', () => {
  it('a refused theme save shows a Banner with the failed, offline or outdated message', async () => {
    const cases: [Error, string][] = [
      [new Error('boom'), 'Preferences could not be saved.'],
      [new AccountError('offline'), 'You are offline. Try again when you are connected.'],
      [
        new AccountError('outdated'),
        "This version of the app can't save these preferences. Update the app, then try again.",
      ],
    ];
    for (const [error, text] of cases) {
      setup('time');
      savePreferences.mockImplementation(() => Promise.reject(error));
      const view = mount();
      fireEvent.click(btn('Theme', 'Match my device'));
      expect((await screen.findByText(text)).textContent).toBe(text);
      view.unmount();
    }
  });

  it('in the demo a theme tap sends no request and writes the demo copy', async () => {
    useSessionStore
      .getState()
      .setSignedIn(
        { id: 'demo', name: 'Demo', email: 'demo@example.test' },
        [],
        { ...saved, theme: 'time' },
        true,
      );
    useUiPreferences.setState({ theme: 'dark', resolved: 'dark' });
    mount();
    fireEvent.click(btn('Theme', 'Match my device'));
    await waitFor(() => expect(savePreferences).toHaveBeenCalledTimes(1));
    // The demo copy gets the device's new mode; the account service keeps it off the network.
    // That no request leaves the device is proved where the network is: account-service.test.ts ("in the demo
    // stays on the device and sends nothing") and the e2e "in the demo a theme tap sends no request".
    expect(savePreferences).toHaveBeenCalledWith({ ...saved, theme: 'system' }, ['theme']);
  });

  it('in the demo Save preferences sends the device mode, so only the Appearance block changes the look (IF-091)', async () => {
    useSessionStore
      .getState()
      .setSignedIn(
        { id: 'demo', name: 'Demo', email: 'demo@example.test' },
        [],
        { ...saved, theme: 'time' },
        true,
      );
    useUiPreferences.setState({ theme: 'dark', resolved: 'dark' });
    mount(<PreferencesPanel />);
    fireEvent.click(screen.getByRole('button', { name: 'Kilograms (kg)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save preferences' }));
    await waitFor(() => expect(savePreferences).toHaveBeenCalledTimes(1));
    expect(savePreferences).toHaveBeenCalledWith({ ...saved, weightUnit: 'kg', theme: 'dark' }, []);
  });
});
