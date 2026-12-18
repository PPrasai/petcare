import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { t } from '../../i18n/t';
import type { MessageKey } from '../../i18n/en';
import { formatMeasurement } from '../../lib/format';
import { useSessionStore } from '../../state/session';
import { EmptyState, Icon, Pill, Tabs, panelId, tabId } from '../../ui';
import type { TabItem } from '../../ui';
import { useHealthList } from '../health/hooks';
import { PetAvatar } from '../shared/PetAvatar';
import { LostPill, NewsLine, PassedLabel, StripNews } from '../shared/PetFlags';
import { usePetFlags } from '../shared/pet-flags';
import { useCan, useHouseholdId } from '../shared/permissions';
import { useServices } from '../shared/services-context';
import { useWideScreen } from '../shared/use-wide-screen';
import { FilesPane, HealthPane } from './lazy-panes';
import { PetEditSheet } from './PetOverview';
import { CarePane, OverviewPane } from './ProfilePanes';
import { PROFILE_TABS } from './profile-tabs';
import type { ProfileTab } from './profile-tabs';
import { ageText } from './age';
import { usePetPhoto } from './PetPhoto';
import { usePaneSwipe } from './use-pane-swipe';
import { useNeighbourTabs } from './use-neighbour-tabs';

export interface StripPet {
  id: string;
  name: string;
  species: string;
  data: Record<string, unknown>;
  dot: 'overdue' | 'today' | 'soon' | 'ok';
}

interface PetProfileProps {
  petId: string;
  tab: ProfileTab;
  onTab: (tab: ProfileTab) => void;
  /** 1 on a pet's own page, 2 where another heading already leads the page. */
  headingLevel: 1 | 2;
  /** Pets to switch between on a phone (most urgent first). */
  strip: StripPet[];
}

/** A pet: header, four tabs that swipe on a phone, and the selected tab's panels. */
export function PetProfile({ petId, tab, onTab, headingLevel, strip }: PetProfileProps) {
  const { pets, measurements } = useServices();
  const householdId = useHouseholdId();
  const prefs = useSessionStore((s) => s.preferences);
  const pet = useQuery({
    queryKey: ['pet', householdId, { id: petId }],
    queryFn: () => pets.get(petId),
    enabled: householdId !== '',
  });
  const weights = useQuery({
    queryKey: ['measurement', householdId, { petId }],
    queryFn: () => measurements.list(householdId, petId),
    enabled: householdId !== '',
  });
  const conditions = useHealthList('condition', petId);
  const { passed } = usePetFlags(petId, pet.data ?? undefined);
  const wide = useWideScreen();
  const canEdit = useCan('update', 'pet');
  const [editing, setEditing] = useState(false);
  const header = useRef<HTMLDivElement>(null);
  const [collapsed, setCollapsed] = useState(false);
  const loaded = pet.data !== undefined && pet.data !== null;
  // PO-002 Q-04: once the header has scrolled away, the phone keeps only the name and the tabs.
  useEffect(() => {
    const node = header.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry) setCollapsed(!entry.isIntersecting && entry.boundingClientRect.bottom < 0);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [loaded, petId]);
  const panel = useRef<HTMLDivElement>(null);
  // The neighbours' scheduler and the swipe. `usePaneSwipe` is called above the scroll-under-the-bar
  // effect below: React runs a component's layout effects in declaration order, so the commit clears
  // the promoted pane's inline transform before that effect reads its `getBoundingClientRect().top`
  // (SPEC-petcare-003 5.12.3, R2 N-1).
  const gesture = useRef<() => boolean>(() => false);
  const neighbours = useNeighbourTabs({
    tab,
    loaded,
    live: () => gesture.current(),
    animating: () => [panel.current, panel.current?.previousElementSibling],
  });
  const order = neighbours.order;
  const swipe = usePaneSwipe({
    paneRef: panel,
    tab,
    onTab,
    labelOf: (id) => t(`profile.tab.${id}`),
    ready: loaded,
    onRest: neighbours.onRest,
  });
  useEffect(() => {
    gesture.current = swipe.live;
  }, [swipe.live]);
  // A new tab keeps the scroll position, but when the page was scrolled past the sticky tab bar,
  // the new tab starts right under the bar instead of somewhere in its middle (phone only; from
  // 860 px the tabs do not stick).
  const shownTab = useRef(tab);
  useLayoutEffect(() => {
    if (shownTab.current === tab) return;
    shownTab.current = tab;
    const node = panel.current;
    const bar = node?.previousElementSibling;
    if (wide || !node || !(bar instanceof HTMLElement)) return;
    const overshoot = node.getBoundingClientRect().top - bar.offsetHeight;
    if (overshoot < 0) window.scrollBy(0, overshoot);
  }, [tab, wide]);
  // A neighbour stands in place over the selected pane's box: its `top` is the pane's `offsetTop`
  // (SPEC-petcare-003 5.12.3 "Its box, at rest"), written after each render of the set.
  useLayoutEffect(() => {
    const node = panel.current;
    if (!node) return;
    const neighbours = node.parentElement?.querySelectorAll<HTMLElement>(
      ':scope > .tabpane.neighbour',
    );
    if (node.style.top) node.style.top = '';
    // No neighbours (desktop, or at rest before the first one): no layout read.
    if (!neighbours || neighbours.length === 0) return;
    const top = `${node.offsetTop}px`;
    for (const el of neighbours) {
      if (el.style.top !== top) el.style.top = top;
    }
  });
  const photo = usePetPhoto(pet.data);

  const tabs: TabItem<ProfileTab>[] = PROFILE_TABS.map((id) => ({
    id,
    label: t(`profile.tab.${id}`),
  }));

  if (pet.isSuccess && !pet.data) {
    return (
      <div className="detail">
        <p>{t('pets.notFound')}</p>
      </div>
    );
  }
  if (!pet.data) return <div className="detail" />;

  const record = pet.data;
  const name = String(record.data.name);
  const latestWeight = (weights.data ?? []).filter((m) => m.data.kind === 'weight').at(-1);
  const facts = [
    String(record.data.breed ?? '') ||
      t(`pets.species.${String(record.data.species)}` as MessageKey),
    typeof record.data.birthDate === 'string' ? ageText(record.data.birthDate, new Date()) : '',
    latestWeight ? formatMeasurement('weight', Number(latestWeight.data.value), prefs) : '',
  ].filter(Boolean);
  const active = (conditions.data ?? []).filter((c) => typeof c.data.resolvedOn !== 'string');
  const Heading = headingLevel === 1 ? 'h1' : 'h2';
  const dot = strip.find((p) => p.id === petId)?.dot;
  const title = <Heading>{name}</Heading>;

  return (
    <div className="detail" data-collapsed={collapsed}>
      <Link to="/" className="back">
        <Icon name="back" /> {t('pets.back')}
      </Link>
      {strip.length > 1 ? (
        <nav className="strip" aria-label={t('profile.switchPet')}>
          {strip.map((p) => (
            <Link
              key={p.id}
              to="/pets/$petId"
              params={{ petId: p.id }}
              search={{ tab: 'overview' }}
              aria-current={p.id === petId}
            >
              <PetAvatar pet={p} size={44} dot={p.dot} />
              {p.name}
            </Link>
          ))}
        </nav>
      ) : null}
      <StripNews petId={petId} pets={strip} />
      <div className="ph" ref={header}>
        <PetAvatar pet={record} size={wide ? 64 : 72} badge={photo.badge} labelled />
        <div className="meta">
          {wide || passed ? (
            <div className="hrow">
              {title}
              <PassedLabel petId={petId} />
              <LostPill petId={petId} mode="link" />
              {wide && (dot === 'overdue' || dot === 'today') ? (
                <Pill tone={dot}>
                  {t(dot === 'overdue' ? 'task.tag.overdue' : 'task.tag.today')}
                </Pill>
              ) : null}
            </div>
          ) : (
            <>
              {title}
              <LostPill petId={petId} mode="link" />
            </>
          )}
          <NewsLine petId={petId} mode="link" />
          <p className="muted">{facts.join(' · ')}</p>
          {active.length > 0 ? (
            <div className="tags">
              {active.map((c) => (
                <span key={c.id} className="tag">
                  {String(c.data.name)}
                </span>
              ))}
            </div>
          ) : null}
        </div>
      </div>
      <div className="acts">
        {photo.fileInput}
        {photo.addButton}
        <Link to="/emergency" search={{ pet: petId }} className="btn">
          <Icon name="shield" /> {t('profile.emergencyCard')}
        </Link>
        {wide && canEdit ? (
          <button type="button" className="btn" onClick={() => setEditing(true)}>
            {t('pet.editDetails')}
          </button>
        ) : null}
      </div>
      <Tabs tabs={tabs} value={tab} label={t('pets.tabs')} onChange={onTab} caption={name} />
      {order.map((id) => {
        const selected = id === tab;
        return (
          <div
            key={id}
            ref={selected ? panel : undefined}
            className={selected ? 'tabpane' : 'tabpane neighbour'}
            data-tab={id}
            role={selected ? 'tabpanel' : undefined}
            id={selected ? panelId(id) : undefined}
            aria-labelledby={selected ? tabId(id) : undefined}
            aria-hidden={selected ? undefined : true}
            inert={selected ? undefined : true}
          >
            <Suspense fallback={<EmptyState busy>{t('ui.loading')}</EmptyState>}>
              {id === 'overview' ? (
                <OverviewPane pet={record} onEdit={() => setEditing(true)} />
              ) : null}
              {id === 'health' ? <HealthPane pet={record} /> : null}
              {id === 'files' ? <FilesPane pet={record} /> : null}
              {id === 'care' ? <CarePane pet={record} /> : null}
            </Suspense>
          </div>
        );
      })}
      <PetEditSheet pet={record} open={wide && editing} onClose={() => setEditing(false)} />
    </div>
  );
}
