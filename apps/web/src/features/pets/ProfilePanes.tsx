import { useQuery } from '@tanstack/react-query';
import { useMemo, useRef } from 'react';
import { isMeal, rankPets } from '../../application/ranking';
import type { RankedItem } from '../../application/ranking';
import type { StoredRecord } from '../../application/ports/record-store';
import type { SnoozeFor } from '../../application/today-service';
import type { TodayItem } from '../../application/today';
import { t } from '../../i18n/t';
import { useSessionStore } from '../../state/session';
import { Card, EmptyState, SectionHeader } from '../../ui';
import { CareLists } from '../care/CareLists';
import { Flow } from '../shared/Flow';
import type { FlowPlan } from '../shared/Flow';
import { useHouseholdId } from '../shared/permissions';
import { useServices } from '../shared/services-context';
import { useToastStore } from '../shared/toast';
import { DoneLine, HoldableTask, MoreLink } from '../lists/ShortList';
import { useTickHold } from '../lists/use-tick-hold';
import { useNow } from '../shared/use-now';
import { useWideScreen } from '../shared/use-wide-screen';
import { PetOverview } from './PetOverview';
import type { TaskAction } from './TaskRow';
import { WeightCard } from './WeightCard';

/** "Up next" shows the first few (3 on a phone, 5 from 860 px); the list page has the rest (Q-B). */
const UP_NEXT_PHONE = 3;
const UP_NEXT_WIDE = 5;

/** One pet's tasks, kept fresh by the `today` query key that every local write invalidates. */
function usePetToday(petId: string) {
  const { today } = useServices();
  const householdId = useHouseholdId();
  const tz = useSessionStore((s) => s.preferences.timeZone);
  const userId = useSessionStore((s) => s.user?.id ?? '');
  const now = useNow();
  const show = useToastStore((s) => s.show);
  const view = useQuery({
    queryKey: ['today', householdId, { petId }],
    queryFn: () => today.view(householdId, { now: new Date(), tz, userId, petId }),
    enabled: householdId !== '',
  });
  /** Snooze runs at once; Done and Skip go through the card's tick hold. */
  const snooze = (item: TodayItem, action: 'snoozeHour' | 'snoozeTomorrow') => {
    const until: SnoozeFor = action === 'snoozeHour' ? 'hour' : 'tomorrow';
    today
      .snooze(householdId, userId, item, until, new Date(), tz)
      .catch(() => show(t('form.saveFailed')));
  };
  return { view: view.data, now, tz, snooze };
}

const OVERVIEW_PLAN: FlowPlan = {
  wide: [
    [1, 'upnext'],
    [1.25, 'weight'],
    [1, 'details'],
  ],
  mid: [
    [1, 'upnext', 'details'],
    [1, 'weight'],
  ],
};

export function OverviewPane({ pet, onEdit }: { pet: StoredRecord; onEdit: () => void }) {
  const { view, now, tz, snooze } = usePetToday(pet.id);
  const wide = useWideScreen();
  const open = useMemo<RankedItem[]>(
    () =>
      view ? (rankPets([{ id: pet.id, name: '', archived: false }], view, now)[0]?.open ?? []) : [],
    [view, now, pet.id],
  );
  const card = useRef<HTMLDivElement>(null);
  const hold = useTickHold(open, card, 'form.saveFailed');
  const cap = wide ? UP_NEXT_WIDE : UP_NEXT_PHONE;
  const rows = hold.shown.slice(0, cap);
  const snoozed = new Map((view?.snoozed ?? []).map((i) => [i.key, i]));
  const upnext = (
    <Card data-area="upnext" ref={card}>
      <div className="sech">
        <h2>{t('task.upNext')}</h2>
      </div>
      {rows.map((item) => (
        <HoldableTask
          key={item.key}
          item={item}
          status={item.status}
          held={hold.ticks.get(item.key)}
          snoozed={snoozed.get(item.key)}
          now={now}
          tz={tz}
          onAction={(action: TaskAction) =>
            action === 'done' || action === 'skip'
              ? void hold.tick(item, action === 'skip', item.petName ?? '')
              : snooze(item, action)
          }
        />
      ))}
      <MoreLink count={hold.shown.length - rows.length} petId={pet.id} />
      {view && hold.shown.length === 0 ? <p className="empty">{t('task.upNextEmpty')}</p> : null}
    </Card>
  );
  // Details is an open card at every width (INC-petcare-001 Q-Q); on a phone its own button edits.
  const details = (
    <Card data-area="details">
      <SectionHeader title={t('pet.details')} />
      <PetOverview pet={pet} {...(wide ? { onEdit } : {})} />
    </Card>
  );
  const weight = <WeightCard petId={pet.id} />;
  return (
    <Flow layout="overview" panels={{ upnext, details, weight }} plan={OVERVIEW_PLAN}>
      <div className="stack">
        {upnext}
        {details}
      </div>
      {weight}
    </Flow>
  );
}

/** What the Care tab's Today card is built from: open and snoozed rows, and how many are done. */
interface CareDay {
  open: RankedItem[];
  snoozed: TodayItem[];
  done: number;
}

export function CarePane({ pet }: { pet: StoredRecord }) {
  const { view, now, tz, snooze } = usePetToday(pet.id);
  const day = useMemo<CareDay>(() => {
    if (!view) return { open: [], snoozed: [], done: 0 };
    const ranked = rankPets([{ id: pet.id, name: '', archived: false }], view, now)[0]?.open ?? [];
    return {
      open: ranked.filter((i) => i.status !== 'soon'),
      snoozed: view.snoozed.filter((i) => !isMeal(i)),
      done: view.done.filter((i) => !isMeal(i)).length,
    };
  }, [view, now, pet.id]);
  const card = useRef<HTMLDivElement>(null);
  const hold = useTickHold(day, card, 'form.saveFailed');
  const total = day.open.length + day.snoozed.length + day.done;
  const liveSnoozed = new Map(day.snoozed.map((i) => [i.key, i]));
  const act = (item: TodayItem, action: TaskAction) =>
    action === 'done' || action === 'skip'
      ? void hold.tick(item, action === 'skip', item.petName ?? '')
      : snooze(item, action);
  const today = (
    <Card data-area="today" ref={card}>
      <div className="sech">
        <h2>{t('care.today')}</h2>
        <span className="muted">{t('care.doneCount', { done: day.done, total })}</span>
      </div>
      {hold.shown.open.map((item) => (
        <HoldableTask
          key={item.key}
          item={item}
          status={item.status}
          held={hold.ticks.get(item.key)}
          snoozed={liveSnoozed.get(item.key)}
          now={now}
          tz={tz}
          onAction={(action) => act(item, action)}
        />
      ))}
      {hold.shown.snoozed.map((item) => (
        <HoldableTask
          key={item.key}
          item={item}
          held={undefined}
          now={now}
          tz={tz}
          onAction={(action) => act(item, action)}
        />
      ))}
      <DoneLine count={hold.shown.done} petId={pet.id} />
      {view && hold.shown.open.length + hold.shown.snoozed.length + hold.shown.done === 0 ? (
        <EmptyState>{t('care.todayEmpty')}</EmptyState>
      ) : null}
    </Card>
  );
  return <CareLists pet={pet} today={today} />;
}
