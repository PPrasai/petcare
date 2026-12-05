import { Link } from '@tanstack/react-router';
import { t } from '../../i18n/t';
import type { PetNews } from './pet-flags';
import { newsOf, useEmergencySummary, usePetFlags } from './pet-flags';
import { useWideScreen } from './use-wide-screen';

/** The non-zero parts of the news, joined by " · " (SPEC-petcare-003 5.7.1). */
export function newsText(news: PetNews): string {
  const parts: string[] = [];
  if (news.scans > 0) {
    parts.push(
      news.scans === 1 ? t('pet.newScanOne') : t('pet.newScans', { count: String(news.scans) }),
    );
  }
  if (news.messages > 0) {
    parts.push(
      news.messages === 1
        ? t('pet.newMessageOne')
        : t('pet.newMessages', { count: String(news.messages) }),
    );
  }
  if (news.locations > 0) parts.push(t('pet.newLocation'));
  return parts.join(' · ');
}

/**
 * What is new on the tag, as a line of text. In the Home row it is plain text (the row is a link
 * already); in the profile header it links to the emergency card.
 */
export function NewsLine({ petId, mode = 'text' }: { petId: string; mode?: 'text' | 'link' }) {
  const { news } = usePetFlags(petId);
  if (!news) return null;
  const text = newsText(news);
  if (!text) return null;
  if (mode === 'link') {
    return (
      <Link to="/emergency" search={{ pet: petId }} className="news">
        {text}
      </Link>
    );
  }
  return <span className="news">{text}</span>;
}

/**
 * Under the profile's pet strip: one link for each other pet that has news, to that pet's S-33
 * ("Momo: 1 new message"). Nothing from 860 px, where the strip is hidden and the sidebar shows each
 * pet's dot (SPEC-petcare-003 5.9.2).
 */
export function StripNews({
  petId,
  pets,
}: {
  petId: string;
  pets: readonly { id: string; name: string }[];
}) {
  const wide = useWideScreen();
  const summary = useEmergencySummary(false);
  const byPet = new Map(
    (summary.data?.cards ?? []).flatMap((c) => {
      const news = newsOf(c);
      return news ? [[c.petId, news] as const] : [];
    }),
  );
  const lines = wide
    ? []
    : pets
        .filter((p) => p.id !== petId)
        .flatMap((p) => {
          const news = byPet.get(p.id);
          return news ? [{ id: p.id, text: newsText(news), name: p.name }] : [];
        })
        .filter((line) => line.text !== '');
  if (lines.length === 0) return null;
  return (
    <div className="stack">
      {lines.map((line) => (
        <Link key={line.id} to="/emergency" search={{ pet: line.id }} className="news">
          {t('pet.newsFor', { name: line.name, news: line.text })}
        </Link>
      ))}
    </div>
  );
}

/**
 * The "Lost" pill of a lost pet, nothing otherwise. `link` is the Home row and profile header:
 * the pill takes the finder's owner to the emergency card. `hidden` is the expanded sidebar,
 * where the avatar in the same link already says Lost to screen readers.
 */
export function LostPill({
  petId,
  mode = 'text',
}: {
  petId: string;
  mode?: 'text' | 'link' | 'hidden';
}) {
  const { lost } = usePetFlags(petId);
  if (!lost) return null;
  if (mode === 'link') {
    return (
      <Link
        to="/emergency"
        search={{ pet: petId }}
        className="pill lost"
        aria-label={t('pet.lostPillLink')}
      >
        {t('pet.lostPill')}
      </Link>
    );
  }
  return (
    <span className="pill lost" aria-hidden={mode === 'hidden' ? 'true' : undefined}>
      {t('pet.lostPill')}
    </span>
  );
}

/**
 * "Passed away", small and quiet, after a pet's name; nothing for any other pet. Where the same
 * link holds the avatar (the Remembered rows) it is `aria-hidden`, so the name is read once with
 * the avatar's hidden text.
 */
export function PassedLabel({ petId, hidden }: { petId: string; hidden?: boolean }) {
  const { passed } = usePetFlags(petId);
  if (!passed) return null;
  return (
    <span className="passed-label" aria-hidden={hidden ? 'true' : undefined}>
      {t('pet.passedLabel')}
    </span>
  );
}
