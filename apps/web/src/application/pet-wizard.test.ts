import { careSuggestions } from '@petcare/domain';
import type { CareSuggestion } from '@petcare/domain';
import { describe, expect, it } from 'vitest';
import {
  WIZARD_SLICE,
  approxBirthDate,
  emptyWizard,
  initialChoices,
  nextYear,
  reminderFromSuggestion,
  suggestionStart,
  wizardToPetForm,
} from './pet-wizard';

const NOW = new Date('2026-11-09T10:00:00Z');

describe('care suggestions', () => {
  it('offer the yearly annual check-up last, for every species', () => {
    for (const species of ['dog', 'cat', 'other', 'bird']) {
      const list = careSuggestions(species, WIZARD_SLICE);
      expect(list.at(-1)).toMatchObject({ id: 'checkup', kind: 'yearly' });
    }
    expect(careSuggestions('dog', WIZARD_SLICE).map((s) => s.id)).toEqual([
      'walk',
      'flea',
      'checkup',
    ]);
    expect(careSuggestions('cat', WIZARD_SLICE).map((s) => s.id)).toEqual([
      'flea',
      'brush',
      'checkup',
    ]);
    expect(careSuggestions('other', WIZARD_SLICE).map((s) => s.id)).toEqual(['weighIn', 'checkup']);
  });

  it('start unticked', () => {
    const choices = initialChoices(careSuggestions('dog', WIZARD_SLICE));
    expect(Object.values(choices).every((c) => !c.on)).toBe(true);
  });
});

describe('reminderFromSuggestion', () => {
  const pick = (species: string, id: string): CareSuggestion => {
    const found = careSuggestions(species, WIZARD_SLICE).find((s) => s.id === id);
    if (!found) throw new Error(`no ${id} suggestion for ${species}`);
    return found;
  };
  const walk = pick('dog', 'walk');
  const flea = pick('dog', 'flea');
  const brush = pick('cat', 'brush');
  const choice = (s: { time: string }, day = 7) => ({ on: true, time: s.time, day });

  it('starts a daily reminder today when its time has not passed, tomorrow when it has', () => {
    const early = reminderFromSuggestion(walk, 'Daily walk', choice(walk), 'p', 'UTC', NOW);
    expect(early).toMatchObject({ petId: 'p', title: 'Daily walk', active: true });
    expect(early.schedule).toEqual({
      tz: 'UTC',
      kind: 'daily',
      times: ['18:00'],
      startOn: '2026-11-09',
      notBefore: NOW.toISOString(),
    });
    const late = reminderFromSuggestion(
      walk,
      'Daily walk',
      choice(walk),
      'p',
      'UTC',
      new Date('2026-11-09T19:00:00Z'),
    );
    expect((late.schedule as { startOn: string }).startOn).toBe('2026-11-10');
  });

  it('writes a monthly day and a weekly day, a category and notBefore, and no audience', () => {
    // 09:00 has passed at 10:00, so the first monthly occurrence is tomorrow.
    const monthly = reminderFromSuggestion(flea, 'Flea', choice(flea), 'p', 'UTC', NOW);
    expect(monthly.schedule).toMatchObject({
      kind: 'monthly',
      dayOfMonth: 10,
      startOn: '2026-11-10',
    });
    const weekly = reminderFromSuggestion(brush, 'Brush', choice(brush), 'p', 'UTC', NOW);
    // 2026-11-09 is a Monday; the next Sunday is the 15th.
    expect(weekly.schedule).toMatchObject({
      kind: 'weekly',
      daysOfWeek: [7],
      startOn: '2026-11-15',
    });
    expect(monthly.category).toBe('medication');
    expect(weekly.category).toBe('grooming');
    for (const r of [monthly, weekly]) {
      expect(Object.keys(r).sort()).toEqual(['active', 'category', 'petId', 'schedule', 'title']);
      expect((r.schedule as { notBefore: string }).notBefore).toBe(NOW.toISOString());
    }
  });

  it('starts the yearly check-up in 12 months, clamping 29 February', () => {
    const checkup = pick('dog', 'checkup');
    const r = reminderFromSuggestion(checkup, 'Annual check-up', choice(checkup), 'p', 'UTC', NOW);
    expect(r.category).toBe('vetVisit');
    expect(r.schedule).toEqual({
      tz: 'UTC',
      kind: 'yearly',
      times: ['09:00'],
      startOn: '2027-11-09',
      notBefore: NOW.toISOString(),
    });
    expect(nextYear('2028-02-29')).toBe('2029-02-28');
    expect(nextYear('2026-12-31')).toBe('2027-12-31');
  });

  // DIS-petcare-008: the repeat and the date a suggestion shows can be changed in the wizard.
  it('saves a picked date for the yearly check-up and the monthly flea treatment', () => {
    const checkup = pick('dog', 'checkup');
    const yearly = reminderFromSuggestion(
      checkup,
      'Annual check-up',
      { ...choice(checkup), date: '2027-03-15' },
      'p',
      'UTC',
      NOW,
    );
    expect(yearly.schedule).toMatchObject({ kind: 'yearly', startOn: '2027-03-15' });
    const monthly = reminderFromSuggestion(
      flea,
      'Flea',
      { ...choice(flea), date: '2026-11-21' },
      'p',
      'UTC',
      NOW,
    );
    expect(monthly.schedule).toMatchObject({
      kind: 'monthly',
      dayOfMonth: 21,
      startOn: '2026-11-21',
    });
  });

  it('saves the repeat the person picked instead of the suggested one', () => {
    const asYearly = reminderFromSuggestion(
      flea,
      'Flea',
      { ...choice(flea), kind: 'yearly', date: '2027-01-02' },
      'p',
      'UTC',
      NOW,
    );
    expect(asYearly.schedule).toMatchObject({ kind: 'yearly', startOn: '2027-01-02' });
    const asWeekly = reminderFromSuggestion(
      flea,
      'Flea',
      { ...choice(flea, 3), kind: 'weekly' },
      'p',
      'UTC',
      NOW,
    );
    // 2026-11-09 is a Monday; 09:00 has passed, so the first Wednesday is the 11th.
    expect(asWeekly.schedule).toMatchObject({
      kind: 'weekly',
      daysOfWeek: [3],
      startOn: '2026-11-11',
    });
    const asDaily = reminderFromSuggestion(
      pick('dog', 'checkup'),
      'Check',
      { ...choice(flea), kind: 'daily', date: '2027-05-05' },
      'p',
      'UTC',
      NOW,
    );
    expect(asDaily.schedule).toMatchObject({ kind: 'daily', startOn: '2026-11-10' });
    expect(asDaily.category).toBe('vetVisit');
  });

  it('never saves a picked date before the next possible occurrence', () => {
    const checkup = pick('dog', 'checkup');
    for (const date of ['2026-01-01', '2026-11-09', 'not-a-date']) {
      const r = reminderFromSuggestion(checkup, 'C', { ...choice(checkup), date }, 'p', 'UTC', NOW);
      expect((r.schedule as { startOn: string }).startOn).toBe(
        date === 'not-a-date' ? '2027-11-09' : '2026-11-10',
      );
    }
    expect(suggestionStart('monthly', { time: '23:00', day: 7, date: '' }, 'UTC', NOW)).toBe(
      '2026-11-09',
    );
  });

  // DIS-petcare-009 (A-5): a quarterly flea treatment as "every 90 days".
  it('saves an every-N-days repeat, defaulting to 30 for a bad count', () => {
    const r = reminderFromSuggestion(
      flea,
      'Flea',
      { ...choice(flea), kind: 'everyNDays', everyN: '90', date: '2026-12-01' },
      'p',
      'UTC',
      NOW,
    );
    expect(r.schedule).toMatchObject({ kind: 'everyNDays', everyN: 90, startOn: '2026-12-01' });
    const bad = reminderFromSuggestion(
      flea,
      'Flea',
      { ...choice(flea), kind: 'everyNDays', everyN: '0' },
      'p',
      'UTC',
      NOW,
    );
    expect(bad.schedule).toMatchObject({ kind: 'everyNDays', everyN: 30, startOn: '2026-11-10' });
  });
});

describe('wizard values', () => {
  it('turns an approximate age into an estimated birthday', () => {
    expect(approxBirthDate(3, 'years', '2026-11-09')).toBe('2023-11-09');
    expect(approxBirthDate(2, 'months', '2026-03-31')).toBe('2026-01-31');
    expect(approxBirthDate(1, 'months', '2026-03-31')).toBe('2026-02-28');
    const form = wizardToPetForm(
      { ...emptyWizard, name: 'Momo', ageMode: 'age', age: '3' },
      '2026-11-09',
    );
    expect(form).toMatchObject({ birthDate: '2023-11-09', birthDateEstimated: true });
  });

  it('keeps a name-only pet minimal and the spayed flag only for a known sex', () => {
    const form = wizardToPetForm({ ...emptyWizard, name: 'Momo', neutered: true }, '2026-11-09');
    expect(form).toMatchObject({ name: 'Momo', species: 'dog', neutered: '', birthDate: '' });
    expect(
      wizardToPetForm({ ...emptyWizard, name: 'M', sex: 'female', neutered: true }, '2026-11-09')
        .neutered,
    ).toBe('yes');
  });
});
