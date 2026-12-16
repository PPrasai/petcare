import { describe, expect, it } from 'vitest';
import {
  daysBetween,
  isDue,
  nextState,
  parseStored,
  type Device,
  type InstallState,
} from './install-rule';

const FRESH: InstallState = { opens: 0, notNow: null, never: false, installed: false };
const PHONE: Device = { phoneOrTablet: true, installed: false, noAccount: false };
const DAY0 = '2027-03-27';

/** `YYYY-MM-DD` plus `n` days, counted in UTC so the zone never matters. */
function addDays(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

function open(from: InstallState, n = 1): InstallState {
  let s = from;
  for (let i = 0; i < n; i += 1) s = nextState(s, 'open', DAY0);
  return s;
}

type Answer = 'none' | 'notNow' | 'dismissed' | 'never';
const ANSWERS: Answer[] = ['none', 'notNow', 'dismissed', 'never'];
const GAPS = [0, 1, 13, 14];

/** Every list of `n - 1` gaps taken from GAPS: 4^(n-1) of them. */
function gapPatterns(n: number): number[][] {
  let out: number[][] = [[]];
  for (let i = 0; i < n - 1; i += 1) out = out.flatMap((p) => GAPS.map((g) => [...p, g]));
  return out;
}

describe('install rule: the enumerated set (AC-265)', () => {
  it("The install rule invites from the 3rd opening, even on the same day, waits 14 days after Not now, stops after Don't ask again, and never on a desktop or when installed", () => {
    let cases = 0;
    let gapCases = 0;
    // Every invariant is checked on every case; a broken one is collected (its first 20 kept, with the
    // case) and asserted once, as ~600k expect() calls make the test slow enough to time out.
    const broken: string[] = [];
    let brokenCount = 0;
    const holds = (ok: boolean, rule: string, at: () => string) => {
      if (ok) return;
      brokenCount += 1;
      if (broken.length < 20) broken.push(`${rule}: ${at()}`);
    };
    for (let n = 1; n <= 5; n += 1) gapCases += gapPatterns(n).length;
    expect(gapCases).toBe(341);

    for (let n = 1; n <= 5; n += 1) {
      for (const gaps of gapPatterns(n)) {
        // The answers given at the first and the second invitation; the last one repeats.
        for (const first of ANSWERS) {
          for (const second of ANSWERS) {
            for (const phoneOrTablet of [true, false]) {
              for (const installed of [true, false]) {
                for (const noAccount of [true, false]) {
                  cases += 1;
                  const device: Device = { phoneOrTablet, installed, noAccount };
                  const threshold = noAccount ? 1 : 3;
                  const applies = phoneOrTablet && !installed;
                  let current = FRESH;
                  let day = DAY0;
                  let invitations = 0;
                  let answeredOn: string | null = null;
                  let sawNever = false;
                  for (let i = 0; i < n; i += 1) {
                    if (i > 0) day = addDays(day, gaps[i - 1] as number);
                    current = nextState(current, 'open', day);
                    const at = () =>
                      JSON.stringify({ gaps, first, second, device, opening: i + 1, day });
                    // I5: each opening raises the stored count by one.
                    holds(current.opens === i + 1, 'I5', at);
                    const due = isDue(current, device, day);
                    if (!applies) holds(due === false, 'I1', at);
                    if (sawNever) holds(due === false, 'I2', at);
                    if (applies && !sawNever && answeredOn !== null) {
                      // I3: Not now or dismissed on d: due again from d+14.
                      holds(due === daysBetween(answeredOn, day) >= 14, 'I3', at);
                    }
                    if (applies && !sawNever && answeredOn === null) {
                      // I4: the opening count alone decides.
                      holds(due === current.opens >= threshold, 'I4', at);
                    }
                    if (due) {
                      const answer = invitations === 0 ? first : second;
                      invitations += 1;
                      if (answer !== 'none') current = nextState(current, answer, day);
                      if (answer === 'notNow' || answer === 'dismissed') answeredOn = day;
                      if (answer === 'never') sawNever = true;
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
    expect(cases).toBe(341 * 16 * 8);
    expect({ brokenCount, broken }).toEqual({ brokenCount: 0, broken: [] });
  });

  it('the first invitation does not depend on the days between openings (I5)', () => {
    for (const noAccount of [true, false]) {
      const threshold = noAccount ? 1 : 3;
      for (let n = 1; n <= 5; n += 1) {
        for (const gaps of gapPatterns(n)) {
          let current = FRESH;
          let day = DAY0;
          let first = 0;
          for (let i = 0; i < n; i += 1) {
            if (i > 0) day = addDays(day, gaps[i - 1] as number);
            current = nextState(current, 'open', day);
            if (first === 0 && isDue(current, { ...PHONE, noAccount }, day)) first = i + 1;
          }
          expect(first).toBe(n >= threshold ? threshold : 0);
        }
      }
    }
  });
});

describe('install rule: the boundary table', () => {
  const due = (s: InstallState, day = DAY0, device: Device = PHONE) => isDue(s, device, day);

  it('the 2nd opening is not due, the 3rd is', () => {
    expect(due(open(FRESH, 2))).toBe(false);
    expect(due(open(FRESH, 3))).toBe(true);
  });

  it('three openings on the same day: the 3rd is due', () => {
    let s = FRESH;
    s = nextState(s, 'open', DAY0);
    s = nextState(s, 'open', DAY0);
    expect(isDue(s, PHONE, DAY0)).toBe(false);
    s = nextState(s, 'open', DAY0);
    expect(isDue(s, PHONE, DAY0)).toBe(true);
  });

  it('three openings on three days: the 3rd is due', () => {
    let s = nextState(FRESH, 'open', DAY0);
    s = nextState(s, 'open', addDays(DAY0, 1));
    expect(isDue(s, PHONE, addDays(DAY0, 1))).toBe(false);
    s = nextState(s, 'open', addDays(DAY0, 2));
    expect(isDue(s, PHONE, addDays(DAY0, 2))).toBe(true);
  });

  it('Not now, then an opening on day +13 is not due and on day +14 is due; a second opening on +14 is due too', () => {
    const s = nextState(open(FRESH, 3), 'notNow', DAY0);
    expect(s.notNow).toBe(DAY0);
    expect(due(nextState(s, 'open', addDays(DAY0, 13)), addDays(DAY0, 13))).toBe(false);
    const on14 = nextState(s, 'open', addDays(DAY0, 14));
    expect(due(on14, addDays(DAY0, 14))).toBe(true);
    expect(due(nextState(on14, 'open', addDays(DAY0, 14)), addDays(DAY0, 14))).toBe(true);
  });

  it('a difference across a month end and a DST change is whole days', () => {
    expect(daysBetween('2027-03-27', '2027-04-10')).toBe(14);
    expect(daysBetween('2027-03-27', '2027-04-09')).toBe(13);
    expect(daysBetween('2027-10-20', '2027-11-03')).toBe(14);
  });

  it('dismissed equals Not now', () => {
    const a = nextState(open(FRESH, 3), 'notNow', DAY0);
    const b = nextState(open(FRESH, 3), 'dismissed', DAY0);
    expect(b).toEqual(a);
  });

  it('never stops the invitation for good', () => {
    const s = nextState(open(FRESH, 3), 'never', DAY0);
    expect(s.never).toBe(true);
    expect(due(open(s, 10), addDays(DAY0, 400))).toBe(false);
  });

  it('installed stops the invitation, and a later beforeinstallprompt (offered) clears it', () => {
    const s = nextState(open(FRESH, 3), 'installed', DAY0);
    expect(s.installed).toBe(true);
    expect(due(s)).toBe(false);
    const again = nextState(s, 'offered', DAY0);
    expect(again.installed).toBe(false);
    expect(due(again)).toBe(true);
  });

  it('the device saying installed (standalone) stops it too', () => {
    expect(due(open(FRESH, 3), DAY0, { ...PHONE, installed: true })).toBe(false);
  });

  it('desktop: openings are counted and nothing is due', () => {
    const desktop: Device = { ...PHONE, phoneOrTablet: false };
    const s = open(FRESH, 5);
    expect(s.opens).toBe(5);
    expect(due(s, DAY0, desktop)).toBe(false);
    expect(due(s, DAY0, { ...desktop, noAccount: true })).toBe(false);
  });

  it('no-account mode: due on the 1st opening, with the same Not now and never rules', () => {
    const device: Device = { ...PHONE, noAccount: true };
    const s = open(FRESH, 1);
    expect(due(s, DAY0, device)).toBe(true);
    const later = nextState(s, 'notNow', DAY0);
    expect(due(nextState(later, 'open', addDays(DAY0, 13)), addDays(DAY0, 13), device)).toBe(false);
    expect(due(nextState(later, 'open', addDays(DAY0, 14)), addDays(DAY0, 14), device)).toBe(true);
    expect(due(nextState(s, 'never', DAY0), addDays(DAY0, 99), device)).toBe(false);
  });

  it('a clock set back before the Not now date keeps the wait', () => {
    const s = nextState(open(FRESH, 3), 'notNow', DAY0);
    expect(due(s, addDays(DAY0, -5))).toBe(false);
    expect(due(s, addDays(DAY0, -400))).toBe(false);
  });

  it('the count stays at 999 after a 1000th opening', () => {
    const s = open(FRESH, 1000);
    expect(s.opens).toBe(999);
    expect(open(s).opens).toBe(999);
  });

  it('events other than open do not touch the count', () => {
    const s = open(FRESH, 4);
    for (const e of ['notNow', 'dismissed', 'never', 'installed', 'offered'] as const) {
      expect(nextState(s, e, DAY0).opens).toBe(4);
    }
  });

  it('nextState does not change its input', () => {
    const s = Object.freeze({ ...FRESH });
    expect(nextState(s, 'open', DAY0)).toEqual({ ...FRESH, opens: 1 });
    expect(s.opens).toBe(0);
  });
});

describe('parseStored', () => {
  const good = { v: 1, opens: 4, notNow: '2027-03-27', never: false, installed: true };

  it('reads a stored value', () => {
    expect(parseStored(JSON.stringify(good))).toEqual({
      opens: 4,
      notNow: '2027-03-27',
      never: false,
      installed: true,
    });
  });

  it('reads null, empty, unparsable and non-object values as a fresh state', () => {
    for (const raw of [null, '', 'not json', '[]', 'null', '7', '"x"']) {
      expect(parseStored(raw)).toEqual(FRESH);
    }
  });

  it('reads a v other than 1, or none, as a fresh state', () => {
    expect(parseStored(JSON.stringify({ ...good, v: 2 }))).toEqual(FRESH);
    expect(parseStored(JSON.stringify({ ...good, v: '1' }))).toEqual(FRESH);
    const noV: Partial<typeof good> = { ...good };
    delete noV.v;
    expect(parseStored(JSON.stringify(noV))).toEqual(FRESH);
  });

  it('reads a field of the wrong type as a fresh state', () => {
    for (const bad of [
      { ...good, opens: '4' },
      { ...good, opens: -1 },
      { ...good, opens: 1.5 },
      { ...good, opens: 1000 },
      { ...good, notNow: 5 },
      { ...good, notNow: 'yesterday' },
      { ...good, never: 'no' },
      { ...good, installed: 1 },
    ]) {
      expect(parseStored(JSON.stringify(bad))).toEqual(FRESH);
    }
  });
});
