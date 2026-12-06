import { useRouter } from '@tanstack/react-router';
import { t } from '../../../i18n/t';
import { useFormStackStore } from '../../../state/form-stack';
import { Button } from '../../../ui';

/**
 * "You have an unsaved form." with Resume and Discard (SPEC-petcare-004 5.7.5). Shown on every
 * screen while a stored stack is offered and no form is open, so Resume never meets an open form.
 */
export function ResumeNotice() {
  const router = useRouter();
  const pending = useFormStackStore((s) => s.pending);
  const open = useFormStackStore((s) => s.entries.length > 0);
  if (!pending || open) return null;

  const resume = async () => {
    const target = new URL(pending.path, window.location.origin);
    const here = router.state.location;
    if (target.pathname !== here.pathname || target.search !== here.searchStr) {
      // This navigation does not run clear(): the stack is empty and `path` is set by resume().
      await router.navigate({
        to: target.pathname,
        search: Object.fromEntries(target.searchParams) as never,
      });
    }
    useFormStackStore.getState().resume();
  };

  const discard = () => {
    useFormStackStore.getState().discardPending();
    const heading = document.querySelector<HTMLElement>('#content h1');
    if (heading) {
      heading.tabIndex = -1;
      heading.focus();
    }
  };

  return (
    <div role="status" className="banner resume">
      <span>{t('stack.resumeNotice')}</span>
      <div className="acts">
        <Button onClick={() => void resume()}>{t('stack.resume')}</Button>
        <Button variant="secondary" onClick={discard}>
          {t('stack.discardSaved')}
        </Button>
      </div>
    </div>
  );
}
