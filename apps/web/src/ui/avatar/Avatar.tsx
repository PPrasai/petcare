import type { CSSProperties, ReactNode } from 'react';
import { t } from '../../i18n/t';
import { Illustration, artFor, swatchFor } from './illustrations';

interface AvatarProps {
  petId: string;
  species: string;
  /** Edge length in px. */
  size: number;
  /** A displayable URL of the pet's own photo, when it has one. */
  photoUrl?: string | null;
  /** The accessible text of the photo, for example "Photo of Momo". */
  photoAlt?: string;
  /** The tone of the status dot; no dot without it. */
  dot?: 'overdue' | 'today' | 'soon' | 'ok';
  /** A control laid over the lower right corner, such as the camera badge. */
  badge?: ReactNode;
  /** The pet is lost: a red ring, and from 44 px (56 px with the care dot) a LOST tag (SPEC-petcare-003 5.7.1). */
  lost?: boolean;
  /** New tag activity: a dot at the top right (SPEC-petcare-003 5.7.1). */
  fresh?: boolean;
  /** The pet passed away: a faded photo and a halo (SPEC-petcare-003 5.8.4). */
  passed?: boolean;
  /** A visible "Passed away" label follows, so the hidden text is left out. */
  labelled?: boolean;
}

/** The smallest avatar that has room for the LOST tag, and with the care dot (SPEC-petcare-003 5.9.4). */
const TAG_FROM = 44;
const TAG_FROM_WITH_DOT = 56;

/** The pet's photo, or the species illustration when there is none. */
export function Avatar({
  petId,
  species,
  size,
  photoUrl,
  photoAlt = '',
  dot,
  badge,
  lost,
  fresh,
  passed,
  labelled,
}: AvatarProps) {
  const swatch = swatchFor(petId);
  const style = { '--s': `${size}px`, '--pc': swatch.fill } as CSSProperties;
  return (
    <span
      className={`avwrap${lost ? ' lost' : ''}${passed ? ' passed' : ''}${lost && badge ? ' hasbadge' : ''}${lost && dot ? ' hasdot' : ''}`}
    >
      <span className="av" style={style}>
        {photoUrl ? (
          <img
            src={photoUrl}
            alt={photoAlt}
            width={size}
            height={size}
            loading="lazy"
            decoding="async"
          />
        ) : (
          <Illustration art={artFor(species)} fill={swatch.fill} ink={swatch.ink} />
        )}
        {lost && size >= (dot ? TAG_FROM_WITH_DOT : TAG_FROM) ? (
          <b className="avtag" aria-hidden="true">
            {t('pet.lostTag')}
          </b>
        ) : null}
        {lost ? <span className="vh">{t('pet.lostA11y')}</span> : null}
        {fresh ? <span className="vh">{t('pet.newA11y')}</span> : null}
        {passed && !labelled ? <span className="vh">{t('pet.passedA11y')}</span> : null}
      </span>
      {passed ? <i className={`halo${size < 32 ? ' small' : ''}`} aria-hidden="true" /> : null}
      {dot ? <i className={`sdot ${dot}`} /> : null}
      {fresh ? <i className={`ndot${size < 32 ? ' small' : ''}`} aria-hidden="true" /> : null}
      {badge}
    </span>
  );
}
