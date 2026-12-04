import { t } from '../../i18n/t';
import { useUpdateStore } from '../../state/update-store';
import { Button } from '../../ui';

/**
 * "A new version is ready. Reload" above the screen content (SPEC-petcare-003 5.7.6). It has no
 * close button and never reloads by itself, so nothing typed is lost.
 */
export function UpdateBanner() {
  const ready = useUpdateStore((s) => s.updateReady);
  const apply = useUpdateStore((s) => s.apply);
  if (!ready) return null;
  return (
    <div role="status" className="banner upd">
      <span>{t('app.updateReady')}</span>
      <Button onClick={() => apply()}>{t('app.updateReload')}</Button>
    </div>
  );
}
