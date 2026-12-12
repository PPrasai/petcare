import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { t } from '../../i18n/t';
import { useSessionStore } from '../../state/session';
import { Card, EmptyState, Line } from '../../ui';
import { useHouseholdId } from '../shared/permissions';
import { listSearch } from '../lists/ShortList';
import { useServices } from '../shared/services-context';
import { useWideScreen } from '../shared/use-wide-screen';
import { activityText, activityWhen } from '../shared/activity-text';

/** Recent activity shows the latest 3 on a phone and 20 from 860 px; the full history is "See all" (Q-G). */
const PHONE = 3;
const WIDE = 20;

/**
 * Recent activity (SPEC-petcare-002 P7): care logs, completions and notes of one pet with who did
 * them, newest first, with a "See all" link to the Done list.
 */
export function RecentActivity({ petId }: { petId: string }) {
  const { log, households } = useServices();
  const householdId = useHouseholdId();
  const tz = useSessionStore((s) => s.preferences.timeZone);
  const me = useSessionStore((s) => s.user?.id ?? '');
  const shown = useWideScreen() ? WIDE : PHONE;
  const entries = useQuery({
    queryKey: ['today', 'activity', householdId, petId],
    queryFn: () => log.activity(householdId, petId),
    enabled: householdId !== '',
  });
  const members = useQuery({
    queryKey: ['members', householdId],
    queryFn: () => households.members(householdId),
    enabled: householdId !== '',
    retry: false,
  });
  const now = new Date();

  const who = (id: string) =>
    id === me
      ? t('activity.you')
      : (members.data?.find((m) => m.userId === id)?.name ?? t('activity.someone'));
  const when = (iso: string) => activityWhen(iso, tz, now);

  const all = entries.data ?? [];
  return (
    <Card data-area="act">
      <div className="sech">
        <h2>{t('activity.title')}</h2>
        {all.length > 0 ? (
          <Link to="/list" search={listSearch('done', petId)} className="linkbtn">
            {t('home.seeAll')}
          </Link>
        ) : null}
      </div>
      {entries.data && all.length === 0 ? <EmptyState>{t('activity.empty')}</EmptyState> : null}
      {all.length > 0 ? (
        <ul aria-label={t('activity.title')}>
          {all.slice(0, shown).map((e) => (
            <Line
              key={e.key}
              testId="activity-row"
              title={activityText(e)}
              sub={t('activity.sub', { when: when(e.at), who: who(e.by) })}
            />
          ))}
        </ul>
      ) : null}
    </Card>
  );
}
