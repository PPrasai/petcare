import { applyUpdate } from '../../app/pwa';
import { useUpdateStore } from '../../app/update-store';
import { t } from '../../i18n/t';
import { Button } from '../../ui';

/**
 * "A new version is ready. Reload" above the screen content (SPEC-petcare-003 5.7.6). It has no
 * close button and never reloads by itself, so nothing typed is lost.
 */
export function UpdateBanner() {
  const ready = useUpdateStore((s) => s.updateReady);
  if (!ready) return null;
  return (
    <div role="status" className="banner upd">
      <span>{t('app.updateReady')}</span>
      <Button onClick={() => applyUpdate()}>{t('app.updateReload')}</Button>
    </div>
  );
}
