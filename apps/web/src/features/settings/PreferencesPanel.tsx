import { PUSH_TYPES, isKnownTimeZone, preferencesSchema } from '@petcare/domain';
import type { Preferences } from '@petcare/domain';
import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { AccountError } from '../../application/ports/account-api';
import { t } from '../../i18n/t';
import type { MessageKey } from '../../i18n/en';
import { useSessionStore } from '../../state/session';
import { useUiPreferences } from '../../state/ui-preferences';
import {
  Banner,
  Button,
  Card,
  Disclosure,
  SectionHeader,
  SegmentedControl,
  TextField,
} from '../../ui';
import { useServices } from '../shared/services-context';
import { AppearanceBlock } from './AppearanceBlock';

const opts = (pairs: [string, string][]) => pairs.map(([value, label]) => ({ value, label }));

/** A segmented preference: the visible label names the group (SPEC-petcare-003 5.10.6). */
function PrefSegment({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <div className="fld">
      <span id={id} className="label">
        {label}
      </span>
      <SegmentedControl labelledBy={id} value={value} options={options} onChange={onChange} />
    </div>
  );
}

/** Units, time zone, date format, currency, theme and reminder lead times (CAP-19). */
export function PreferencesPanel() {
  const { account } = useServices();
  const saved = useSessionStore((s) => s.preferences);
  const [draft, setDraft] = useState<Preferences>(saved);
  const [note, setNote] = useState<{ tone: 'info' | 'warn'; text: string } | null>(null);
  // From 860 px the form scrolls inside its card with Save pinned to the bottom edge, so the note
  // under the button can be out of view after a save. Each new note is brought into view (DEF-064).
  const noteRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    noteRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [note]);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<Preferences>) => setDraft({ ...draft, ...patch });

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setNote(null);
    if (!isKnownTimeZone(draft.timeZone) || !preferencesSchema.safeParse(draft).success) {
      setNote({ tone: 'warn', text: t('settings.prefs.invalid') });
      return;
    }
    setBusy(true);
    try {
      // The demo copy's theme can be older than the device's mode: send the device's own, so only the
      // Appearance block changes the look (IF-091). An account's saved theme already follows the device.
      const { demo } = useSessionStore.getState();
      const theme = demo ? useUiPreferences.getState().theme : saved.theme;
      await account.savePreferences({ ...draft, theme }, []);
      setNote({ tone: 'info', text: t('settings.prefs.saved') });
    } catch (error) {
      const kind = error instanceof AccountError ? error.kind : null;
      const key =
        kind === 'offline'
          ? 'settings.offline'
          : kind === 'outdated'
            ? 'settings.prefs.outdated'
            : 'settings.prefs.failed';
      setNote({ tone: 'warn', text: t(key) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card data-area="prefs">
      <SectionHeader title={t('settings.prefs.title')} />
      <AppearanceBlock />
      <form
        className="fstack"
        onSubmit={(e) => void submit(e)}
        aria-label={t('settings.prefs.title')}
      >
        <div className="row2 prefgrid">
          <PrefSegment
            label={t('settings.prefs.weight')}
            value={draft.weightUnit}
            options={opts([
              ['kg', t('unit.kg')],
              ['lb', t('unit.lb')],
            ])}
            onChange={(v) => set({ weightUnit: v === 'lb' ? 'lb' : 'kg' })}
          />
          <PrefSegment
            label={t('settings.prefs.length')}
            value={draft.lengthUnit}
            options={opts([
              ['cm', t('unit.cm')],
              ['in', t('unit.in')],
            ])}
            onChange={(v) => set({ lengthUnit: v === 'in' ? 'in' : 'cm' })}
          />
        </div>
        <div className="row2 prefgrid">
          <PrefSegment
            label={t('settings.prefs.temperature')}
            value={draft.temperatureUnit}
            options={opts([
              ['c', t('unit.c')],
              ['f', t('unit.f')],
            ])}
            onChange={(v) => set({ temperatureUnit: v === 'f' ? 'f' : 'c' })}
          />
          <PrefSegment
            label={t('settings.prefs.dateFormat')}
            value={draft.dateFormat}
            options={opts([
              ['iso', t('dateFormat.iso')],
              ['dmy', t('dateFormat.dmy')],
              ['mdy', t('dateFormat.mdy')],
            ])}
            onChange={(v) => {
              set({ dateFormat: v === 'dmy' || v === 'mdy' ? v : 'iso' });
            }}
          />
        </div>
        <div className="row2 prefgrid">
          <TextField
            label={t('settings.prefs.timeZone')}
            value={draft.timeZone}
            onChange={(e) => set({ timeZone: e.target.value.trim() })}
          />
          <TextField
            label={t('settings.prefs.currency')}
            value={draft.currency}
            maxLength={3}
            onChange={(e) => set({ currency: e.target.value.toUpperCase() })}
          />
        </div>
        <Disclosure title={t('settings.prefs.timing')} hint={t('settings.prefs.timingHint')}>
          <fieldset className="checks">
            <legend>{t('settings.prefs.lead')}</legend>
            {PUSH_TYPES.map((type) => (
              <TextField
                key={type}
                type="number"
                min={0}
                label={t('settings.prefs.leadFor', { type: t(`pushType.${type}` as MessageKey) })}
                value={draft.leadMinutes[type]}
                onChange={(e) =>
                  set({ leadMinutes: { ...draft.leadMinutes, [type]: Number(e.target.value) } })
                }
              />
            ))}
          </fieldset>
          <div className="checks">
            <label>
              <input
                type="checkbox"
                checked={draft.pushEnabled}
                onChange={(e) => set({ pushEnabled: e.target.checked })}
              />
              {t('settings.prefs.pushEnabled')}
            </label>
          </div>
          <fieldset className="checks">
            <legend>{t('settings.prefs.pushTypes')}</legend>
            {PUSH_TYPES.map((type) => (
              <label key={type}>
                <input
                  type="checkbox"
                  checked={draft.pushTypes.includes(type)}
                  onChange={(e) =>
                    set({
                      pushTypes: e.target.checked
                        ? [...draft.pushTypes, type]
                        : draft.pushTypes.filter((p) => p !== type),
                    })
                  }
                />
                {t(`pushType.${type}` as MessageKey)}
              </label>
            ))}
          </fieldset>
        </Disclosure>
        <Button type="submit" disabled={busy}>
          {t('settings.prefs.save')}
        </Button>
        {note ? (
          <Banner ref={noteRef} tone={note.tone}>
            {note.text}
          </Banner>
        ) : null}
      </form>
    </Card>
  );
}
