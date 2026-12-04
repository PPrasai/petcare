import { useQuery } from '@tanstack/react-query';
import type { EmergencyActivity as Activity } from '../../application/ports/emergency-api';
import { t } from '../../i18n/t';
import { Banner, Card, Disclosure, EmptyState, Line, SectionHeader } from '../../ui';
import { useServices } from '../shared/services-context';
import { useNow } from '../shared/use-now';
import { relativeTime } from '../shared/when';

/** On a phone the list shows this many, then "Show all" for the rest (SPEC-petcare-003 5.6.4). */
const FIRST = 10;

type Entry =
  | { kind: 'scan'; at: string; key: string; scan: Activity['scans'][number] }
  | { kind: 'reply'; at: string; key: string; reply: Activity['replies'][number] };

const PHONE = /^\+?[\d\s().-]{5,}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function Contact({ value }: { value: string }) {
  if (EMAIL.test(value)) return <a href={`mailto:${value}`}>{value}</a>;
  if (PHONE.test(value)) return <a href={`tel:${value.replace(/[^+\d]/g, '')}`}>{value}</a>;
  return <span>{value}</span>;
}

/** The finder's location on OpenStreetMap; nothing loads until it is tapped. */
const mapUrl = ({ lat, lng }: { lat: number; lng: number }) =>
  `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=17/${lat}/${lng}`;

function EntryLine({ entry, now }: { entry: Entry; now: Date }) {
  const when = <span className="muted">{relativeTime(entry.at, now)}</span>;
  if (entry.kind === 'scan') {
    return (
      <Line
        title={t('emergency.scanTitle', {
          device: t(`emergency.device.${entry.scan.device}`),
        })}
        aside={when}
      />
    );
  }
  const { message, contact, location } = entry.reply;
  return (
    <Line
      title={t('emergency.replyTitle')}
      sub={
        <span className="reply">
          {message ? <span className="msg">{message}</span> : null}
          {contact ? <Contact value={contact} /> : null}
          {location ? (
            <a href={mapUrl(location)} target="_blank" rel="noopener noreferrer">
              {t('emergency.openMap')}
            </a>
          ) : null}
        </span>
      }
      aside={when}
    />
  );
}

/**
 * "Scans and messages" of the active link (S-33, SPEC-petcare-003 5.6.4), for every member who
 * can read the card. Refetched on focus and every minute while the screen is open.
 */
export function EmergencyActivity({ cardId, wide }: { cardId: string; wide: boolean }) {
  const { emergency } = useServices();
  const now = useNow();
  const activity = useQuery({
    queryKey: ['emergency-activity', cardId],
    queryFn: () => emergency.listActivity(cardId),
    refetchOnWindowFocus: 'always',
    refetchInterval: 60_000,
  });
  const entries: Entry[] = activity.data
    ? [
        ...activity.data.scans.map((scan, i) => ({
          kind: 'scan' as const,
          at: scan.at,
          key: `s${i}-${scan.at}`,
          scan,
        })),
        ...activity.data.replies.map((reply) => ({
          kind: 'reply' as const,
          at: reply.at,
          key: reply.id,
          reply,
        })),
      ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    : [];
  const count = activity.data?.scanCount ?? 0;
  // From 860 px the panel scrolls, so everything is listed; on a phone, 10 and then "Show all".
  const shown = wide ? entries : entries.slice(0, FIRST);
  const rest = wide ? [] : entries.slice(FIRST);
  return (
    <Card data-area="activity">
      <SectionHeader title={t('emergency.activityTitle')} />
      {activity.isPending ? (
        <EmptyState busy>{t('ui.loading')}</EmptyState>
      ) : activity.isError ? (
        <Banner tone="warn">{t('ui.loadFailed')}</Banner>
      ) : entries.length === 0 ? (
        <EmptyState>{t('emergency.noActivity')}</EmptyState>
      ) : (
        <>
          <p className="muted">
            {count === 1
              ? t('emergency.scanCountOne')
              : t('emergency.scanCount', { count: String(count) })}
          </p>
          <ul data-testid="emergency-activity">
            {shown.map((entry) => (
              <EntryLine key={entry.key} entry={entry} now={now} />
            ))}
          </ul>
          {rest.length > 0 ? (
            <Disclosure title={t('emergency.showAll')}>
              <ul>
                {rest.map((entry) => (
                  <EntryLine key={entry.key} entry={entry} now={now} />
                ))}
              </ul>
            </Disclosure>
          ) : null}
        </>
      )}
    </Card>
  );
}
