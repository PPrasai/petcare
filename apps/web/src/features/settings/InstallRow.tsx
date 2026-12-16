import { useState } from 'react';
import { t } from '../../i18n/t';
import { isPhoneOrTablet, isStandalone } from '../../lib/platform';
import { useInstallStore } from '../../state/install-store';
import { Button, Line } from '../../ui';
import { InstallHowTo } from '../shell/InstallHowTo';

/**
 * "Install the app" in the device card (INC-petcare-003 Q-D): phones and tablets only, and only while
 * the app is not installed. It ignores "Not now" and "Don't ask again".
 */
export function InstallRow() {
  const installed = useInstallStore((s) => s.installed);
  const [howTo, setHowTo] = useState(false);
  if (installed || !isPhoneOrTablet() || isStandalone()) return null;

  const install = async () => {
    const store = useInstallStore.getState();
    const result = await store.promptInstall();
    if (result === 'accepted') store.answer('installed');
    else if (result === 'dismissed') store.answer('dismissed');
    else setHowTo(true);
  };

  return (
    <>
      <Line
        as="div"
        title={t('settings.install.title')}
        sub={t('settings.install.hint')}
        actions={<Button onClick={() => void install()}>{t('settings.install.action')}</Button>}
      />
      <InstallHowTo open={howTo} onClose={() => setHowTo(false)} />
    </>
  );
}
