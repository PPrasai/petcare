import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { t } from '../../i18n/t';
import { Avatar } from '../../ui';
import { usePetFlags } from './pet-flags';
import { useServices } from './services-context';

interface PetAvatarProps {
  pet: { id: string; data: Record<string, unknown> };
  size: number;
  dot?: 'overdue' | 'today' | 'soon' | 'ok';
  badge?: ReactNode;
  /** Draw the pet's flags (lost). The finder preview turns them off: the public page has its own banner. */
  flags?: boolean;
}

/** A pet's photo when it has one on this device or on the server, else its species illustration. */
export function PetAvatar({ pet, size, dot, badge, flags = true }: PetAvatarProps) {
  const { files } = useServices();
  const fileId = typeof pet.data.photoFileId === 'string' ? pet.data.photoFileId : '';
  const photo = useQuery({
    queryKey: ['file', fileId],
    queryFn: async () => (await files.open(fileId))?.url ?? null,
    enabled: fileId !== '',
    staleTime: Infinity,
    gcTime: 5 * 60_000,
  });
  const { lost, news } = usePetFlags(pet.id);
  const name = String(pet.data.name ?? '');
  return (
    <Avatar
      petId={pet.id}
      species={String(pet.data.species ?? 'other')}
      size={size}
      photoUrl={photo.data ?? null}
      photoAlt={t('pet.photoAlt', { name })}
      {...(dot ? { dot } : {})}
      badge={badge}
      lost={flags && lost}
      fresh={flags && news !== null}
    />
  );
}
