import { THEME_MODES } from '@petcare/domain';
import type { Preferences } from '@petcare/domain';
import { useId, useState } from 'react';
import { AccountError } from '../../application/ports/account-api';
import type { MessageKey } from '../../i18n/en';
import { t } from '../../i18n/t';
import { nextChange } from '../../lib/theme-schedule';
import type { Look } from '../../lib/theme-schedule';
import { useSessionStore } from '../../state/session';
import { useUiPreferences } from '../../state/ui-preferences';
import { Banner, SegmentedControl } from '../../ui';
import { useServices } from '../shared/services-context';

const LOOKS: Look[] = ['light', 'dawn', 'dusk', 'dark'];
const isLook = (mode: Preferences['theme']): mode is Look => mode !== 'time' && mode !== 'system';
const LOOK_KEY = {
  light: 'theme.light',
  dawn: 'theme.dawn',
  dusk: 'theme.dusk',
  dark: 'theme.dark',
} as const satisfies Record<Look, MessageKey>;
const lookName = (look: Look) => t(LOOK_KEY[look]);

/**
 * The "Appearance" block at the top of the Preferences card (SPEC-petcare-003 5.11.4). A tap applies and
 * saves at once from the session's saved preferences, never from the form draft. It sits outside the
 * form, so its buttons never submit it.
 */
export function AppearanceBlock() {
  const { account } = useServices();
  const saved = useSessionStore((s) => s.preferences);
  const waiting = useSessionStore((s) => s.preferencesPending);
  const mode = useUiPreferences((s) => s.theme);
  const resolved = useUiPreferences((s) => s.resolved);
  const [failure, setFailure] = useState<string | null>(null);
  const themeLabel = useId();
  const lookLabel = useId();
  const hintId = useId();

  const save = async (theme: Preferences['theme']) => {
    setFailure(null);
    try {
      await account.savePreferences({ ...saved, theme }, ['theme']);
    } catch (error) {
      const kind = error instanceof AccountError ? error.kind : null;
      setFailure(
        t(
          kind === 'offline'
            ? 'settings.offline'
            : kind === 'outdated'
              ? 'settings.prefs.outdated'
              : 'settings.prefs.failed',
        ),
      );
    }
  };

  const pickTheme = (value: string) => {
    if (value === 'choose') {
      if (!isLook(mode)) void save(resolved);
      return;
    }
    const next = THEME_MODES.find((m) => m === value);
    if (next && next !== mode) void save(next);
  };
  const pickLook = (value: string) => {
    const next = LOOKS.find((l) => l === value);
    if (next && next !== mode) void save(next);
  };

  let hint: string | null = null;
  if (mode === 'time') {
    const next = nextChange(new Date());
    hint = t('settings.appearance.nowTime', {
      theme: lookName(resolved),
      next: lookName(next.look),
      time: `${String(next.hour).padStart(2, '0')}:00`,
    });
  } else if (mode === 'system') {
    hint = t('settings.appearance.nowDevice', { theme: lookName(resolved) });
  }

  return (
    <div className="appearance">
      <h3>{t('settings.appearance.title')}</h3>
      <div className="fld">
        <span id={themeLabel} className="label">
          {t('settings.prefs.theme')}
        </span>
        <SegmentedControl
          labelledBy={themeLabel}
          {...(hint ? { describedBy: hintId } : {})}
          value={isLook(mode) ? 'choose' : mode}
          options={[
            { value: 'time', label: t('theme.time') },
            { value: 'system', label: t('theme.system') },
            { value: 'choose', label: t('theme.choose') },
          ]}
          onChange={pickTheme}
        />
      </div>
      {isLook(mode) ? (
        <div className="fld">
          <span id={lookLabel} className="label">
            {t('settings.appearance.look')}
          </span>
          <SegmentedControl
            labelledBy={lookLabel}
            value={mode}
            options={LOOKS.map((look) => ({ value: look, label: lookName(look) }))}
            onChange={pickLook}
          />
        </div>
      ) : null}
      {hint ? (
        <p id={hintId} className="muted">
          {hint}
        </p>
      ) : null}
      {waiting ? <p className="muted">{t('settings.prefs.pending')}</p> : null}
      {failure ? <Banner tone="warn">{failure}</Banner> : null}
    </div>
  );
}
