// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// DEF-048/060: load the module once while the file is collected, as every other test file loads its
// imports. Its first load is cold (~0.7 s alone, over 10 s under a full parallel run); each test still
// loads a fresh copy through load().
import './ui-preferences';

// SPEC-petcare-003 5.11.2 T1-4: the device's mode is read once, when the module loads.
const MODES = ['time', 'system', 'light', 'dawn', 'dusk', 'dark'] as const;

// DEF-048: keep the real domain package across resetModules (a mocked module's factory result stays
// cached), so each load re-evaluates ui-preferences only.
vi.mock('@petcare/domain', async (actual) => await actual());

async function load() {
  vi.resetModules();
  return import('./ui-preferences');
}

describe('ui-preferences', () => {
  beforeEach(() => {
    localStorage.clear();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    document.documentElement.removeAttribute('data-theme');
  });

  it('T1-4: stored() keeps each of the six modes and gives time for an unknown, absent or unreadable value', async () => {
    for (const mode of MODES) {
      localStorage.setItem('petcare-theme', mode);
      expect((await load()).useUiPreferences.getState().theme, mode).toBe(mode);
    }
    for (const bad of ['sepia', 'Dusk', '']) {
      localStorage.setItem('petcare-theme', bad);
      expect((await load()).useUiPreferences.getState().theme, bad).toBe('time');
    }
    localStorage.clear();
    expect((await load()).useUiPreferences.getState().theme).toBe('time');
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    });
    expect((await load()).useUiPreferences.getState().theme).toBe('time');
  });

  it('setTheme writes petcare-theme and holds the mode', async () => {
    const { useUiPreferences } = await load();
    useUiPreferences.getState().setTheme('dawn');
    expect(localStorage.getItem('petcare-theme')).toBe('dawn');
    expect(useUiPreferences.getState().theme).toBe('dawn');
  });

  it('setTheme still holds the mode when storage throws', async () => {
    const { useUiPreferences } = await load();
    vi.stubGlobal('localStorage', {
      setItem: () => {
        throw new Error('denied');
      },
    });
    useUiPreferences.getState().setTheme('dusk');
    expect(useUiPreferences.getState().theme).toBe('dusk');
  });

  it('resolved starts from the look the boot script set, and from light when it set none or an unknown value', async () => {
    for (const look of ['light', 'dawn', 'dusk', 'dark'] as const) {
      document.documentElement.dataset.theme = look;
      expect((await load()).useUiPreferences.getState().resolved, look).toBe(look);
    }
    for (const bad of ['sepia', 'Dusk', '']) {
      document.documentElement.dataset.theme = bad;
      expect((await load()).useUiPreferences.getState().resolved, bad).toBe('light');
    }
    document.documentElement.removeAttribute('data-theme');
    expect((await load()).useUiPreferences.getState().resolved).toBe('light');
  });
});
