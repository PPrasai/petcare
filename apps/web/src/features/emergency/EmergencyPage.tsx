import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { t } from '../../i18n/t';
import { Card, Chip, EmptyState, PageHeader } from '../../ui';
import { PetAvatar } from '../shared/PetAvatar';
import type { NewsSnapshot } from '../shared/pet-flags';
import { newsOf, useEmergencySummary, useLostPetIds } from '../shared/pet-flags';
import { useWideScreen } from '../shared/use-wide-screen';
import { useHouseholdId } from '../shared/permissions';
import { useServices } from '../shared/services-context';
import { EmergencyPanel } from './EmergencyPanel';

/** After this long the page stops waiting for the summary and uses what the cache holds. */
const SUMMARY_WAIT_MS = 3000;
/** `newSince` of a card that was never seen: every scan and reply is new. */
const EPOCH = '1970-01-01T00:00:00.000Z';

/**
 * Every pet's emergency card in one place (CAP-11). `?pet=` picks the pet shown; without it, the
 * first pet with news, else the first lost pet, else the first pet, chosen once per visit after the
 * summary has been read again (SPEC-petcare-003 5.9.2).
 */
export function EmergencyPage({ petId }: { petId?: string | undefined }) {
  const { pets } = useServices();
  const householdId = useHouseholdId();
  const navigate = useNavigate();
  const wide = useWideScreen();
  const list = useQuery({
    queryKey: ['pet', householdId],
    queryFn: () => pets.list(householdId),
    enabled: householdId !== '',
  });
  const choices = (list.data ?? []).filter((p) => !p.data.archivedAt);
  // An archived pet is shown when `?pet=` names it (its banner links here); the chips stay active-only.
  const named = (list.data ?? []).find((p) => p.id === petId && p.deletedAt === null);

  // The summary is read again when S-33 opens; the choice and the news snapshot wait for that read
  // to settle (or 3 s, for an offline phone), and use what the cache holds then.
  const summary = useEmergencySummary(false, true);
  const lostIds = useLostPetIds();
  const [capped, setCapped] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setCapped(true), SUMMARY_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);
  const fresh = !summary.isFetching || capped;
  // A read that settled with an error means nothing is new, even with news in the cache; only the
  // 3 s cap with the read still pending falls back to the cache (SPEC-petcare-003 5.9.2, IF-010).
  const cards = summary.isError ? [] : (summary.data?.cards ?? []);
  const [picked, setPicked] = useState<string | null>(null);
  if (!named && picked === null && choices.length > 0 && list.isSuccess && fresh) {
    if (!lostIds.isPending || capped) {
      const withNews = choices.find((p) => newsOf(cards.find((c) => c.petId === p.id)));
      const lost = choices.find((p) => lostIds.data?.includes(p.id));
      setPicked((withNews ?? lost ?? choices[0])?.id ?? null);
    }
  }
  const pet = named ?? choices.find((p) => p.id === picked) ?? (picked ? choices[0] : undefined);
  const waiting = !pet && choices.length > 0;

  // The snapshot of the shown pet's news, taken once and kept until the page is left or another pet
  // is chosen: the seen request and later refetches do not change what this visit shows.
  const [snap, setSnap] = useState<{ petId: string; value: NewsSnapshot } | null>(null);
  if (pet && fresh && snap?.petId !== pet.id) {
    const entry = cards.find((c) => c.petId === pet.id);
    const news = newsOf(entry);
    setSnap({
      petId: pet.id,
      value:
        entry && news ? { newSince: entry.seenAt ?? EPOCH, news } : { newSince: null, news: null },
    });
  }
  const snapshot: NewsSnapshot =
    pet && snap?.petId === pet.id ? snap.value : { newSince: undefined, news: null };

  const chips =
    choices.length > 1 ? (
      <div className="tags" role="group" aria-label={t('emergency.pickPet')}>
        {choices.map((p) => (
          <Chip
            key={p.id}
            className="pchip"
            pressed={p.id === pet?.id}
            onClick={() =>
              void navigate({
                to: '/emergency',
                search: { pet: p.id },
                replace: true,
                resetScroll: false,
              })
            }
          >
            <PetAvatar pet={p} size={26} />
            {String(p.data.name)}
          </Chip>
        ))}
      </div>
    ) : null;
  const none = list.isSuccess && !pet ? <EmptyState>{t('pets.empty')}</EmptyState> : null;

  return (
    <>
      <PageHeader
        title={t('emergency.title')}
        lede={t('emergency.lede')}
        {...(wide && chips ? { actions: chips } : {})}
      />
      {wide && none ? (
        <div className="two" data-layout="single">
          <Card data-area="empty">{none}</Card>
        </div>
      ) : (
        none
      )}
      {wide ? null : chips}
      {waiting ? (
        <Card>
          <EmptyState busy>{t('ui.loading')}</EmptyState>
        </Card>
      ) : null}
      {pet ? <EmergencyPanel key={pet.id} pet={pet} snapshot={snapshot} /> : null}
    </>
  );
}
