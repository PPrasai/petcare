import { useQuery } from '@tanstack/react-query';
import { EmergencyError } from '../../application/ports/emergency-api';
import { useSessionStore } from '../../state/session';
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
  /** New tag activity since the member last opened S-33; null when there is none. */
  news: PetNews | null;
}

/**
 * The flags every place that shows a pet draws from. `lost` comes from the emergency cards synced
 * to this device, so it works offline. One query serves every caller; the runtime invalidates
 * `['emergencyCard']` (a prefix) after a write or a pull, which refreshes it. `news` comes from
 * the server's summary (account sessions only): a failed or missing read leaves it as it was, or
 * null, never an error.
 */
export function usePetFlags(petId: string): PetFlags {
  const { emergency } = useServices();
  const householdId = useHouseholdId();
  const demo = useSessionStore((s) => s.demo);
  const lostIds = useQuery({
    queryKey: ['emergencyCard', householdId, 'lost'],
    queryFn: () => emergency.lostPetIds(householdId),
    enabled: householdId !== '',
  });
  const summary = useQuery({
    queryKey: ['emergency-summary', householdId],
    queryFn: async () => {
      try {
        return await emergency.summary(householdId);
      } catch (error) {
        // A 404 (not a member, or an older server) means nothing is new.
        if (error instanceof EmergencyError && error.kind === 'notFound') return { cards: [] };
        throw error;
      }
    },
    enabled: householdId !== '' && !demo,
    refetchOnWindowFocus: true,
    refetchInterval: 60_000,
    staleTime: 30_000,
    retry: false,
  });
  const entry = summary.data?.cards.find((c) => c.petId === petId);
  const news =
    entry && entry.newScans + entry.newMessages + entry.newLocations > 0
      ? { scans: entry.newScans, messages: entry.newMessages, locations: entry.newLocations }
      : null;
  return { lost: lostIds.data?.includes(petId) ?? false, news };
}
