import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ConflictItem } from '../../application/ports/remote-api';
import { t, tn } from '../../i18n/t';
import { formatDate } from '../../lib/format';
import { useConnectivityStore } from '../../state/connectivity';
import { useSessionStore } from '../../state/session';
import { Banner, Card, Disclosure, EmptyState, Line, PageHeader, SectionHeader } from '../../ui';
import { useDemo } from '../shared/demo';
import { Flow } from '../shared/Flow';
import type { FlowPlan } from '../shared/Flow';
import { useHouseholdId } from '../shared/permissions';
import { useServices } from '../shared/services-context';
import { useToastStore } from '../shared/toast';
import { useWideScreen } from '../shared/use-wide-screen';
import { LastSyncedLine } from './LastSyncedLine';

const show = (value: unknown): string =>
  value === null || value === undefined
    ? '—'
    : typeof value === 'string'
      ? value
      : JSON.stringify(value);

export function ConflictLine({ conflict, onDone }: { conflict: ConflictItem; onDone: () => void }) {
  const { conflicts } = useServices();
  const toast = useToastStore((s) => s.show);
  const prefs = useSessionStore((s) => s.preferences);
  const open = conflict.resolvedAt === null;
  const field = conflict.field ?? conflict.recordType;
  const sub =
    conflict.reason === 'updateAfterDelete'
      ? t('conflict.updateAfterDelete')
      : `${t('conflict.kept', { value: show(conflict.keptValue) })} · ${t('conflict.replaced', { value: show(conflict.replacedValue) })}`;
  const failed = () => toast(t('form.saveFailed'));
  // Only a meal preset amount half needs the async pair check; every other conflict is decided now, so
  // Restore is on the first render and the line does not move. The key sits under the record type, so a
  // pull that changes the preset runs the check again.
  const canRestore = open && conflicts.canRestore(conflict);
  const amountHalf = conflict.recordType === 'mealPreset' && /^quantity(Unit)?$/.test(field);
  const pair = useQuery({
    queryKey: [conflict.recordType, 'restorable', conflict.id, conflict.createdAt],
    queryFn: () => conflicts.restorable(conflict),
    enabled: canRestore && amountHalf,
  });
  const showRestore = canRestore && (!amountHalf || pair.data !== false);
  const checking = amountHalf && pair.data === undefined;
  // The value goes back first; a dismiss that then fails does not undo it, so it is caught alone.
  const restore = async () => {
    try {
      await conflicts.restoreValue(conflict);
    } catch {
      failed();
      return;
    }
    try {
      await conflicts.dismiss(conflict);
    } catch {
      failed();
    }
    onDone();
  };
  return (
    <Line
      title={t('conflict.what', { type: conflict.recordType, field })}
      sub={
        <>
          {sub}
          <span className="sub2">
            {open ? formatDate(conflict.createdAt, prefs) : t('conflict.resolved')}
          </span>
        </>
      }
      actions={
        open ? (
          <>
            {showRestore ? (
              <button
                type="button"
                className="linkbtn"
                disabled={checking}
                aria-label={t('conflict.restoreLabel', { field })}
                onClick={() => void restore()}
              >
                {t('conflict.restore')}
              </button>
            ) : null}
            <button
              type="button"
              className="linkbtn"
              aria-label={t('conflict.dismissLabel', { field })}
              onClick={() => void conflicts.dismiss(conflict).then(onDone).catch(failed)}
            >
              {t('conflict.dismiss')}
            </button>
          </>
        ) : null
      }
    />
  );
}

/** Sync activity: conflicts to review (with "restore this value") and changes the server refused. */
const PLAN: FlowPlan = {
  wide: [
    [1, 'status', 'changes'],
    [1, 'reviewed', 'problems'],
  ],
  mid: [
    [1, 'status', 'changes'],
    [1, 'reviewed', 'problems'],
  ],
};

export function SyncPage() {
  const { sync, conflicts } = useServices();
  const householdId = useHouseholdId();
  const client = useQueryClient();
  const online = useConnectivityStore((s) => s.online);
  const pending = useConnectivityStore((s) => s.pendingCount);
  const lastSyncedAt = useConnectivityStore((s) => s.lastSyncedAt);
  const problems = useQuery({
    queryKey: ['syncProblems', lastSyncedAt],
    queryFn: () => sync.problems(),
  });
  const list = useQuery({
    queryKey: ['syncConflicts', householdId, lastSyncedAt],
    queryFn: () => conflicts.list(householdId),
    enabled: householdId !== '',
  });
  const refresh = () => client.invalidateQueries({ queryKey: ['syncConflicts'] });
  const open = (list.data ?? []).filter((c) => c.resolvedAt === null);
  const done = (list.data ?? []).filter((c) => c.resolvedAt !== null);
  const demo = useDemo();
  const wide = useWideScreen();
  const lede = demo
    ? t('sync.demo.lede')
    : !online
      ? t('sync.offline')
      : pending === 0
        ? t('sync.upToDate')
        : tn('sync.pending', pending);

  const history = (
    <ul>
      {done.map((c) => (
        <ConflictLine key={c.id} conflict={c} onDone={() => void refresh()} />
      ))}
    </ul>
  );

  const status = (
    <Card data-area="status">
      <SectionHeader title={t('syncPage.status')} />
      <LastSyncedLine />
    </Card>
  );
  const changes = (
    <Card data-area="changes">
      <SectionHeader title={t('conflict.title')} />
      {list.isError ? (
        <Banner tone="warn">{t('ui.loadFailed')}</Banner>
      ) : open.length === 0 ? (
        <EmptyState>{t('conflict.none')}</EmptyState>
      ) : (
        <ul>
          {open.map((c) => (
            <ConflictLine key={c.id} conflict={c} onDone={() => void refresh()} />
          ))}
        </ul>
      )}
    </Card>
  );
  const reviewed = (
    <Card data-area="reviewed">
      <SectionHeader title={t('conflict.history', { count: String(done.length) })} />
      {history}
    </Card>
  );
  // Below 860 px the history is a Card with a Disclosure, or nothing with no history (it resets its
  // open state across 860 px by design, SPEC-petcare-003 5.12.1).
  const phoneHistory =
    done.length > 0 ? (
      <Card>
        <Disclosure title={t('conflict.history', { count: String(done.length) })}>
          {history}
        </Disclosure>
      </Card>
    ) : null;
  const problemsCard = (
    <Card data-area="problems">
      <SectionHeader title={t('syncPage.problems')} />
      {problems.data?.length === 0 ? <EmptyState>{t('syncPage.noProblems')}</EmptyState> : null}
      <ul>
        {problems.data?.map((p) => (
          <Line
            key={p.id}
            title={t('sync.error', { code: p.code })}
            sub={`${p.recordType} · ${p.at}`}
          />
        ))}
      </ul>
    </Card>
  );
  return (
    <>
      <PageHeader title={t('syncPage.title')} lede={lede} />
      <Flow
        layout={wide ? 'sync' : undefined}
        panels={{
          status,
          changes,
          reviewed: wide ? reviewed : phoneHistory,
          problems: problemsCard,
        }}
        plan={PLAN}
        flat={[
          ['status', 'changes'],
          ['reviewed', 'problems'],
        ]}
      />
    </>
  );
}
