import { Link } from '@tanstack/react-router';
import { t } from '../../i18n/t';
import { usePetFlags } from './pet-flags';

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
