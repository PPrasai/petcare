import { Link, useNavigate } from '@tanstack/react-router';
import { useCallback, useMemo, useState } from 'react';
import { rankPets, summarize } from '../../application/ranking';
import type { HomeSummary, RankedItem } from '../../application/ranking';
import type { StoredRecord } from '../../application/ports/record-store';
import type { TodayView } from '../../application/today';
import { t, tn } from '../../i18n/t';
import { Disclosure, EmptyState, Icon } from '../../ui';
import { usePresence } from '../../ui/use-presence';
import { PetProfile } from '../pets/PetProfile';
import type { StripPet } from '../pets/PetProfile';
import type { ProfileTab } from '../pets/profile-tabs';
import { useCan } from '../shared/permissions';
import { useServices } from '../shared/services-context';
import { useToastStore } from '../shared/toast';
import { undoAction } from '../shared/undo-action';
import { useNow } from '../shared/use-now';
import { useWideScreen } from '../shared/use-wide-screen';
import { HomeDashboard, Remembered } from './HomeDashboard';
import { PetRow } from './PetRow';
import { NOTHING, useHomeData } from './use-home-data';

const hourIn = (now: Date, tz: string) =>
  Number(now.toLocaleString('en-GB', { timeZone: tz, hour: 'numeric', hour12: false })) % 24;

function Lede({ summary }: { summary: HomeSummary }) {
  if (summary.kind === 'overdue') {
    const { item, more } = summary;
    const rest = more > 0 ? ` ${tn('home.ledeMore', more)}` : '';
    return (
      <>
        <b>{t('home.ledeSubject', { pet: item.petName ?? '', task: item.title.toLowerCase() })}</b>{' '}
        {t('home.ledeOverdue')}
        {rest}
      </>
    );
  }
  if (summary.kind === 'today') {
    const { item, count } = summary;
    return (
      <>
        {tn('home.ledeLeft', count)}
        <b>{item.title.toLowerCase()}</b>
        {t('home.ledeFor', { pet: item.petName ?? '' })}
      </>
    );
  }
  return <>{t('home.ledeClear')}</>;
}

/** What the order is held on while the Undo toast is open (PO-petcare-002 Q-01). */
interface Hold {
  /** The tasks as they were before the first tick, so rows do not jump under the finger. */
  view: TodayView;
  /** Ticked task keys and the completion each one wrote, for Undo. */
  done: Map<string, StoredRecord>;
  /** The toast that holds the order; the hold ends when it closes or is replaced. */
  toast: number;
}

/**
 * Home: the household's pets, most urgent first. On a phone a row opens the profile; from 860 px
 * the profile sits beside the list, with the most urgent pet selected until another is chosen.
 */
export function HomePage({ petId, tab }: { petId?: string; tab?: ProfileTab }) {
  const { today } = useServices();
  const { householdId, tz, user, list, view, homePets } = useHomeData();
  const canAdd = useCan('create', 'pet');
  const now = useNow();
  const wide = useWideScreen();
  const navigate = useNavigate();
  const [localTab, setLocalTab] = useState<ProfileTab>('overview');
  const [hold, setHold] = useState<Hold | null>(null);
  const showToast = useToastStore((s) => s.show);
  const dismissToast = useToastStore((s) => s.dismiss);
  const toastOpen = useToastStore((s) => s.message !== null);
  const toastSerial = useToastStore((s) => s.serial);

  // The order is held while the toast that offers Undo is the one on screen.
  const holding = hold !== null && toastOpen && toastSerial === hold.toast;
  const active = holding ? hold : null;
  const shown = active ? active.view : (view.data ?? NOTHING);
  const ranked = useMemo(() => rankPets(homePets, shown, now), [homePets, shown, now]);
  // The re-sort after the hold moves the rows by transform only (SPEC-petcare-003 5.12.4, M4-3).
  const presence = usePresence(ranked, (r) => r.pet.id);

  const check = useCallback(
    async (item: RankedItem, petName: string, already: boolean) => {
      const earlier = active?.done.get(item.key);
      if (already && earlier) {
        // Ticking a ticked task takes it back.
        try {
          await today.undo(earlier);
        } catch {
          showToast(t('form.undoActionFailed'));
          return;
        }
        const rest = new Map(active?.done);
        rest.delete(item.key);
        if (rest.size === 0) dismissToast();
        else if (active) setHold({ ...active, done: rest });
        return;
      }
      try {
        const completion = await today.complete(householdId, item, false, new Date());
        const done = new Map(active?.done).set(item.key, completion);
        showToast(t('home.checkDone', { task: item.title, pet: petName }), {
          undo: undoAction(() => today.undo(completion)),
        });
        setHold({
          view: active?.view ?? view.data ?? NOTHING,
          done,
          toast: useToastStore.getState().serial,
        });
      } catch {
        showToast(t('home.checkFailed'));
      }
    },
    [active, today, householdId, view.data, showToast, dismissToast],
  );
  const archived = homePets.filter((p) => p.archived && !p.passed);
  const remembered = homePets.filter((p) => p.passed);
  // A new account has no pets at all: the page invites the first one instead of showing a bare list.
  const firstRun = list.isSuccess && homePets.length === 0;
  const summary = useMemo(() => summarize(ranked), [ranked]);

  const selectedId = petId;
  const activeTab = petId ? (tab ?? 'overview') : localTab;
  const onTab = (next: ProfileTab) => {
    if (petId) {
      void navigate({
        to: '/pets/$petId',
        params: { petId },
        search: { tab: next },
        replace: true,
        // A tab is part of the page: switching it must not jump the page to the top.
        resetScroll: false,
      });
    } else {
      setLocalTab(next);
    }
  };

  const strip: StripPet[] = ranked.map((r) => ({
    id: r.pet.id,
    name: r.pet.name,
    species: String(r.pet.record.data.species),
    data: r.pet.record.data,
    dot: r.status === 'clear' ? 'ok' : r.status,
  }));

  const hour = hourIn(now, tz);
  const greeting = t(hour < 12 ? 'home.morning' : hour < 18 ? 'home.afternoon' : 'home.evening', {
    name: (user?.name ?? '').split(' ')[0] ?? '',
  });
  const dateLabel = now.toLocaleDateString(undefined, {
    timeZone: tz,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
  const Greeting = petId ? 'h2' : 'h1';

  if (wide && !petId) {
    return (
      <HomeDashboard
        ranked={ranked}
        view={shown}
        pets={homePets}
        householdId={householdId}
        now={now}
        tz={tz}
        label={dateLabel}
        greeting={greeting}
        lede={firstRun ? t('home.firstRun.lede') : <Lede summary={summary} />}
        firstRun={firstRun}
        held={new Set(holding ? hold.done.keys() : [])}
        onCheck={(item, petName, already) => void check(item, petName, already)}
      />
    );
  }

  return (
    <div className={`split ${petId ? 'open' : ''}`}>
      <div className="listcol">
        <div className="greet">
          <span className="label">{dateLabel}</span>
          <Greeting>{greeting}</Greeting>
          <p className="lede">{firstRun ? t('home.firstRun.lede') : <Lede summary={summary} />}</p>
        </div>
        {firstRun ? (
          <EmptyState
            icon="paw"
            title={t('home.firstRun.title')}
            action={
              canAdd ? (
                <Link to="/pets/new" search={{ step: 1 }} className="btn primary">
                  <Icon name="plus" /> {t('pets.add')}
                </Link>
              ) : undefined
            }
          >
            {t(canAdd ? 'home.firstRun.body' : 'pets.empty')}
          </EmptyState>
        ) : (
          <ul className="plist" aria-label={t('home.listLabel')} {...presence.listProps}>
            {presence.rows.map(({ item: r }) => (
              <PetRow
                key={r.pet.id}
                ranked={r}
                selected={r.pet.id === selectedId}
                now={now}
                tz={tz}
                checked={holding && r.top !== null && hold.done.has(r.top.key)}
                onCheck={(item, already) => void check(item, r.pet.name, already)}
              />
            ))}
            {canAdd ? (
              <li>
                <Link to="/pets/new" search={{ step: 1 }} className="addrow">
                  <Icon name="plus" /> {t('pets.add')}
                </Link>
              </li>
            ) : null}
          </ul>
        )}
        {archived.length > 0 ? (
          <Disclosure
            title={t('home.archived')}
            hint={t('home.archivedCount', { count: archived.length })}
          >
            <ul className="plist">
              {archived.map((p) => (
                <li key={p.id} className="line">
                  <Link
                    to="/pets/$petId"
                    params={{ petId: p.id }}
                    search={{ tab: 'overview' }}
                    className="rowmain"
                  >
                    <b>{p.name}</b>
                  </Link>
                </li>
              ))}
            </ul>
          </Disclosure>
        ) : null}
        <Remembered pets={remembered} />
      </div>
      {selectedId ? (
        <PetProfile
          petId={selectedId}
          tab={activeTab}
          onTab={onTab}
          headingLevel={petId ? 1 : 2}
          strip={strip}
        />
      ) : (
        <div className="detail" />
      )}
    </div>
  );
}
