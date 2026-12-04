import { useQuery } from '@tanstack/react-query';
import { useHouseholdId } from './permissions';
import { useServices } from './services-context';

/** What is new on a pet's tag since the member last looked (SPEC-petcare-003 5.7.1, slice F3). */
export interface PetNews {
  scans: number;
  messages: number;
  locations: number;
}

export interface PetFlags {
  lost: boolean;
  /** Always null until slice F3 adds the summary query. */
  news: PetNews | null;
}

/**
 * The flags every place that shows a pet draws from. `lost` comes from the emergency cards synced
 * to this device, so it works offline. One query serves every caller; the runtime invalidates
 * `['emergencyCard']` (a prefix) after a write or a pull, which refreshes it.
 */
export function usePetFlags(petId: string): PetFlags {
  const { emergency } = useServices();
  const householdId = useHouseholdId();
  const lostIds = useQuery({
    queryKey: ['emergencyCard', householdId, 'lost'],
    queryFn: () => emergency.lostPetIds(householdId),
    enabled: householdId !== '',
  });
  return { lost: lostIds.data?.includes(petId) ?? false, news: null };
}
