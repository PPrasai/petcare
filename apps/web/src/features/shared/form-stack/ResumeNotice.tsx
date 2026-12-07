import { useRouter } from '@tanstack/react-router';
import type { HealthType } from '../../../application/health-service';
import type { Services } from '../../../application/services';
import { t } from '../../../i18n/t';
import type { StackEntry } from '../../../state/form-stack';
import { useFormStackStore } from '../../../state/form-stack';
import { Button } from '../../../ui';
import { useHouseholdId } from '../permissions';
import { useServicesOrNull } from '../services-context';
import { useToastStore } from '../toast';
import { focusScreen } from './opener';

/**
 * "You have an unsaved form." with Resume and Discard (SPEC-petcare-004 5.7.5). Shown on every
 * screen while a stored stack is offered and no form is open, so Resume never meets an open form.
 */
export function ResumeNotice() {
  const router = useRouter();
  const services = useServicesOrNull();
  const householdId = useHouseholdId();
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
    // A stored form for a record or pet that has since gone cannot be saved: it is dropped (F9).
    const alive = services ? await survivors(services, householdId, pending.entries) : null;
    const dropped = useFormStackStore
      .getState()
      .resume(alive ? (entry) => alive.has(entry.id) : undefined);
    if (dropped > 0) useToastStore.getState().show(t('stack.resumeDropped'));
  };

  const discard = () => {
    useFormStackStore.getState().discardPending();
    focusScreen();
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

const HEALTH: Record<string, HealthType> = {
  vaccination: 'vaccination',
  visit: 'vetVisit',
  medication: 'medication',
  symptom: 'symptomEntry',
  condition: 'condition',
};

/** The ids of the stored entries whose pet and record (for an edit) still exist. */
async function survivors(
  services: Services,
  householdId: string,
  entries: StackEntry[],
): Promise<Set<string>> {
  const pets = new Map<string, boolean>();
  const records = new Map<string, Set<string>>();
  const alive = new Set<string>();
  for (const entry of entries) {
    const args = (entry.args ?? {}) as { petId?: unknown; recordId?: unknown };
    try {
      if (typeof args.petId === 'string') {
        if (!pets.has(args.petId))
          pets.set(args.petId, (await services.pets.get(args.petId)) !== undefined);
        if (!pets.get(args.petId)) continue;
      }
      if (entry.mode === 'edit' && typeof args.recordId === 'string') {
        const key = entry.kind;
        if (!records.has(key)) {
          const rows =
            key === 'contact'
              ? await services.contacts.list(householdId)
              : HEALTH[key]
                ? await services.health.all(HEALTH[key], householdId)
                : [];
          records.set(key, new Set(rows.map((r) => r.id)));
        }
        if (!records.get(key)?.has(args.recordId)) continue;
      }
      alive.add(entry.id);
    } catch {
      // A lookup that fails is not proof the record is gone: keep the form.
      alive.add(entry.id);
    }
  }
  return alive;
}
