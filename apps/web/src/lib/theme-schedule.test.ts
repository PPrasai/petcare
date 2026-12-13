import { describe, expect, it } from 'vitest';
import {
  THEME_BG,
  THEME_WINDOWS,
  nextChange,
  resolveTheme,
  type Look,
  type ThemeMode,
} from './theme-schedule';

// QA-71 (SPEC-petcare-003 5.11.2): the look each mode shows. The table is written out, not derived from THEME_WINDOWS.
const at = (hour: number, minute = 0) => new Date(2026, 5, 15, hour, minute, 0);

// Local hour -> look for Time of day: dark 20:00-04:59, dawn 05:00-07:59, light 08:00-16:59, dusk 17:00-19:59.
const BY_HOUR: Look[] = [
  'dark',
  'dark',
  'dark',
  'dark',
  'dark', // 00-04
  'dawn',
  'dawn',
  'dawn', // 05-07
  'light',
  'light',
  'light',
  'light',
  'light',
  'light',
  'light',
  'light',
  'light', // 08-16
  'dusk',
  'dusk',
  'dusk', // 17-19
  'dark',
  'dark',
  'dark',
  'dark', // 20-23
];

const MODES: ThemeMode[] = ['time', 'system', 'light', 'dawn', 'dusk', 'dark'];

function expected(mode: ThemeMode, hour: number, deviceDark: boolean): Look {
  if (mode === 'time') return BY_HOUR[hour] as Look;
  if (mode === 'system') return deviceDark ? 'dark' : 'light';
  return mode;
}

describe('resolveTheme', () => {
  const boundaries: [number, number][] = [
    [4, 59],
    [5, 0],
    [7, 59],
    [8, 0],
    [16, 59],
    [17, 0],
    [19, 59],
    [20, 0],
  ];
  const instants: [number, number][] = [
    ...Array.from({ length: 24 }, (_, h): [number, number] => [h, 0]),
    ...boundaries,
  ];

  it('T1-6: resolveTheme gives the expected look for six modes, every hour and each boundary minute, on light and dark devices', () => {
    for (const mode of MODES) {
      for (const [h, m] of instants) {
        for (const deviceDark of [false, true]) {
          expect(
            resolveTheme(mode, at(h, m), deviceDark),
            `${mode} ${h}:${m} dark=${deviceDark}`,
          ).toBe(expected(mode, h, deviceDark));
        }
      }
    }
  });

  it('time ignores the device and system ignores the clock', () => {
    expect(resolveTheme('time', at(12), true)).toBe('light');
    expect(resolveTheme('system', at(3), false)).toBe('light');
    expect(resolveTheme('system', at(12), true)).toBe('dark');
  });
});

describe('THEME_WINDOWS and THEME_BG', () => {
  it('hold the SPEC-003 5.11.2 values', () => {
    expect(THEME_WINDOWS).toEqual({ dawn: 5, light: 8, dusk: 17, dark: 20 });
    expect(THEME_BG).toEqual({
      light: '#f2f1ef',
      dawn: '#f7e6cc',
      dusk: '#152039',
      dark: '#14161c',
    });
  });
});

describe('nextChange', () => {
  const cases: [number, number, Look, number][] = [
    [0, 0, 'dawn', 5],
    [4, 59, 'dawn', 5], // across midnight: dark runs to the dawn window
    [5, 0, 'light', 8],
    [7, 59, 'light', 8],
    [8, 0, 'dusk', 17],
    [16, 59, 'dusk', 17],
    [17, 0, 'dark', 20],
    [19, 59, 'dark', 20],
    [20, 0, 'dawn', 5],
    [23, 59, 'dawn', 5], // evening: dawn is tomorrow
  ];
  for (const [h, m, look, hour] of cases) {
    it(`at ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')} the next look is ${look} at ${hour}`, () => {
      expect(nextChange(at(h, m))).toEqual({ look, hour });
    });
  }
});
