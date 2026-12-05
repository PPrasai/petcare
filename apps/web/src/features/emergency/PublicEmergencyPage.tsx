import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useRef, useState } from 'react';
import { EmergencyError } from '../../application/ports/emergency-api';
import type {
  PublicEmergencyBoard,
  PublicEmergencyCard,
} from '../../application/ports/emergency-api';
import { t } from '../../i18n/t';
import { en } from '../../i18n/en';
import type { MessageKey } from '../../i18n/en';
import { formatDate } from '../../lib/format';
import { Avatar, Banner, Button, EmptyState, Icon, Line } from '../../ui';
import { Brand } from '../auth/AuthSide';
import { useServices } from '../shared/services-context';
import { useWideScreen } from '../shared/use-wide-screen';
import { FinderForm } from './FinderForm';
import { PublicBoard } from './PublicBoard';

const FACTS = ['colour', 'markings', 'microchipId'] as const;
const LISTS = ['allergies', 'conditions', 'medications'] as const;

/** The species names the app knows; any other value is shown as the owner typed it. */
const species = (id: string) => {
  const key = `pets.species.${id}`;
  return key in en ? t(key as MessageKey) : id;
};

function CallButton({ phone, className }: { phone: string; className?: string }) {
  return (
    <a href={`tel:${phone.replace(/[^+\d]/g, '')}`} className={`btn primary ${className ?? ''}`}>
      <Icon name="phone" />
      {t('public.call', { phone })}
    </a>
  );
}

function CardView({
  card,
  token,
  wide,
  onGone,
  onSent,
  onDirtyChange,
  linkGone,
  scrollTick,
  sentRef,
}: {
  card: PublicEmergencyCard;
  token: string;
  wide: boolean;
  onGone: () => void;
  onSent: (message: string | undefined) => void;
  onDirtyChange: (dirty: boolean) => void;
  /** The board read found the link gone while the finder had typed text. */
  linkGone: boolean;
  scrollTick: number;
  sentRef: { current: string | null };
}) {
  const own = { dateFormat: 'iso', timeZone: 'UTC' } as const;
  const subtitle = [card.breed, card.species ? species(card.species) : null]
    .filter(Boolean)
    .join(' · ');
  const facts = FACTS.filter((key) => card[key]);
  const lists = LISTS.filter((key) => card[key]?.length);
  const hasContact = Boolean(card.ownerDisplayName || card.ownerPhone || card.notes);
  const alert = card.isLost ? (
    <div role="alert" className="alert">
      <b>{t('public.lost')}</b>
      {card.lostSince ? (
        <span>{t('public.lostSince', { date: formatDate(card.lostSince, own) })}</span>
      ) : null}
      {card.lostMessage ? (
        <span>
          <q>{card.lostMessage}</q>
        </span>
      ) : null}
      {card.ownerPhone ? <CallButton phone={card.ownerPhone} /> : null}
    </div>
  ) : null;
  const panels = (
    <>
      <div className="card pad hero" data-area="id">
        <div className="who">
          <Avatar
            petId={token}
            species={card.species ?? 'other'}
            size={wide ? 120 : 96}
            photoUrl={card.hasPhoto ? `/api/public/emergency/${token}/photo` : null}
            photoAlt={t('public.photoAlt')}
          />
          <div className="meta">
            <h1>{card.name ?? t('public.title')}</h1>
            {subtitle ? <span className="muted">{subtitle}</span> : null}
          </div>
        </div>
        {facts.length > 0 ? (
          <dl className="facts">
            {facts.map((key) => (
              <div key={key}>
                <dt className="label">{t(`public.${key}` as MessageKey)}</dt>
                <dd data-copyable={key === 'microchipId' ? '' : undefined}>{String(card[key])}</dd>
              </div>
            ))}
          </dl>
        ) : null}
      </div>
      {lists.length > 0 ? (
        <div className="card pad" data-area="medical">
          <div className="sech">
            <h2>{t('public.medical')}</h2>
          </div>
          {lists.map((key) => (
            <div key={key}>
              <h3>{t(`public.${key}` as MessageKey)}</h3>
              <div className="tags">
                {(card[key] ?? []).map((value) => (
                  <span key={value} className="tag">
                    {value}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : null}
      {hasContact ? (
        <div className="card pad" data-area="found">
          <div className="sech">
            <h2>{t('public.ifFound')}</h2>
          </div>
          {card.ownerDisplayName || card.ownerPhone ? (
            <Line
              as="div"
              title={card.ownerDisplayName ?? t('public.ownerDisplayName')}
              sub={card.ownerDisplayName ? t('public.ownerDisplayName') : undefined}
              aside={card.ownerPhone ? <span>{card.ownerPhone}</span> : undefined}
            />
          ) : null}
          {card.notes ? <p className="notes">{card.notes}</p> : null}
          {card.ownerPhone && !card.isLost ? (
            <CallButton phone={card.ownerPhone} className="call" />
          ) : null}
        </div>
      ) : null}
      <PublicBoard
        board={card.board ?? []}
        name={card.name}
        scrollTick={scrollTick}
        wide={wide}
        sentRef={sentRef}
      />
      <FinderForm
        token={token}
        name={card.name}
        onGone={onGone}
        onSent={onSent}
        onDirtyChange={onDirtyChange}
        closed={linkGone}
      />
    </>
  );
  return (
    <main className="public">
      {alert}
      {wide ? (
        <div className="two" data-layout="public">
          {panels}
        </div>
      ) : (
        panels
      )}
      <footer className="stack">
        <p className="muted">{t('public.footer')}</p>
      </footer>
    </main>
  );
}

/** How often the open page reads the board again (SPEC-petcare-003 5.7.3). */
const BOARD_REFRESH_MS = 30_000;

/**
 * The page once the card is known. The board query lives here, not in the page above, because
 * it is seeded from the card on its first render: it reads again 30 s later, not at once. It
 * reads `/board`, which records no scan, and writes what it finds into the card's data.
 */
function LoadedPage({
  card,
  cardUpdatedAt,
  token,
  wide,
}: {
  card: PublicEmergencyCard;
  cardUpdatedAt: number;
  token: string;
  wide: boolean;
}) {
  const { emergency } = useServices();
  const queryClient = useQueryClient();
  const [scrollTick, setScrollTick] = useState(0);
  const [linkGone, setLinkGone] = useState(false);
  const dirty = useRef(false);
  // What the finder just sent: the board tells it from other people's new entries (PublicBoard).
  const sentRef = useRef<string | null>(null);
  const onDirtyChange = useCallback((value: boolean) => {
    dirty.current = value;
  }, []);
  const setCardGone = () => queryClient.setQueryData(['publicEmergency', token], null);
  const board = useQuery<PublicEmergencyBoard>({
    queryKey: ['publicEmergencyBoard', token],
    queryFn: async () => {
      const fresh = await emergency.publicBoard(token);
      if (fresh === null) {
        // The link is gone (404). Unsent text keeps the form so the finder can copy it.
        if (dirty.current) setLinkGone(true);
        else setCardGone();
        throw new EmergencyError('notFound');
      }
      queryClient.setQueryData<PublicEmergencyCard | null>(['publicEmergency', token], (old) => {
        if (!old) return old;
        // The two lost fields are present exactly when the card GET would send them.
        const next: PublicEmergencyCard = { ...old, isLost: fresh.isLost, board: fresh.board };
        if (fresh.lostSince !== undefined) next.lostSince = fresh.lostSince;
        else delete next.lostSince;
        if (fresh.lostMessage !== undefined) next.lostMessage = fresh.lostMessage;
        else delete next.lostMessage;
        return next;
      });
      return fresh;
    },
    initialData: () => ({
      isLost: card.isLost,
      board: card.board ?? [],
      ...(card.lostSince !== undefined ? { lostSince: card.lostSince } : {}),
      ...(card.lostMessage !== undefined ? { lostMessage: card.lostMessage } : {}),
    }),
    initialDataUpdatedAt: cardUpdatedAt,
    // The app's global staleTime is Infinity, which would make a focus do nothing.
    staleTime: 0,
    refetchOnMount: false,
    refetchInterval: BOARD_REFRESH_MS,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    retry: false,
    gcTime: 0,
    enabled: !linkGone,
  });
  return (
    <CardView
      card={card}
      token={token}
      wide={wide}
      scrollTick={scrollTick}
      linkGone={linkGone}
      onDirtyChange={onDirtyChange}
      sentRef={sentRef}
      // After a send the board is read again, not the card: a card GET after 10 minutes would
      // record another scan (SPEC-petcare-003 5.7.3, CON-petcare-003 2.7.6). A failed read
      // changes nothing.
      onSent={(message) => {
        // What was typed is sent: it is not unsent text, whatever the board read finds.
        dirty.current = false;
        sentRef.current = message ?? null;
        void board.refetch().then((r) => r.isSuccess && setScrollTick((n) => n + 1));
      }}
      // A reply to a revoked link gets 404: the page shows Gone, as a fresh load would.
      onGone={setCardGone}
    />
  );
}

/** The public page behind an emergency QR code: no account, only what the owner switched on. */
export function PublicEmergencyPage({ token }: { token: string }) {
  const { emergency } = useServices();
  const wide = useWideScreen();
  const card = useQuery({
    queryKey: ['publicEmergency', token],
    queryFn: () => emergency.publicCard(token),
    retry: false,
    gcTime: 0,
  });
  // A failed refetch leaves the data in place: the error shows only when there is none.
  const body =
    card.data === undefined && card.isPending ? (
      <main className="public">
        <EmptyState busy>{t('public.loading')}</EmptyState>
      </main>
    ) : card.data === undefined ? (
      <main className="public">
        <Banner tone="warn">{t('ui.loadFailed')}</Banner>
        <div className="acts">
          <Button variant="secondary" onClick={() => void card.refetch()}>
            {t('ui.retry')}
          </Button>
        </div>
      </main>
    ) : !card.data ? (
      <main className="public">
        <EmptyState title={t('public.title')} headingLevel={1}>
          {t('public.gone')}
        </EmptyState>
      </main>
    ) : (
      <LoadedPage card={card.data} cardUpdatedAt={card.dataUpdatedAt} token={token} wide={wide} />
    );
  // From 860 px a top bar sits above the page, which fills the window (S-04).
  return wide ? (
    <div className="pubwrap">
      <div className="pubtop">
        <Brand />
        <span className="muted">{t('public.title')}</span>
      </div>
      {body}
    </div>
  ) : (
    body
  );
}
