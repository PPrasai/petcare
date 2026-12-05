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
  /** The pet is archived as "Passed away". It wins over `lost` and `news` (SPEC-petcare-003 5.8.4). */
  passed: boolean;
}

/**
 * What S-33 remembers about the shown pet's news for the whole visit (SPEC-petcare-003 5.9.2).
 * `newSince`: a time (scans and replies after it are "New"), `null` (nothing is new), or `undefined`
 * (the snapshot is not taken yet, so marking seen waits).
 */
export interface NewsSnapshot {
  newSince: string | null | undefined;
  news: PetNews | null;
}

/** The news counts of one summary entry, or null when nothing is new. */
export function newsOf(
  entry: { newScans: number; newMessages: number; newLocations: number } | undefined,
): PetNews | null {
  return entry && entry.newScans + entry.newMessages + entry.newLocations > 0
    ? { scans: entry.newScans, messages: entry.newMessages, locations: entry.newLocations }
    : null;
}

/**
 * The summary query. Every caller shares one cache entry; only `poll` adds the 60 s timer, and only
 * `readOnMount` (S-33, SPEC-petcare-003 5.9.2) reads again on every mount, whatever the stale time.
 */
export function useEmergencySummary(poll: boolean, readOnMount = false) {
  const { emergency } = useServices();
  const householdId = useHouseholdId();
  const demo = useSessionStore((s) => s.demo);
  return useQuery({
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
    refetchInterval: poll ? 60_000 : false,
    // A push refreshes it at once (SPEC-petcare-003 5.9.3); the timer only runs while looked at.
    refetchIntervalInBackground: false,
    staleTime: 30_000,
    retry: false,
    ...(readOnMount ? { refetchOnMount: 'always' as const } : {}),
  });
}

/** Reads the summary every 60 s while the app is open (SPEC-petcare-003 5.7.1): mounted once. */
export function useEmergencySummaryPoll(): void {
  useEmergencySummary(true);
}

/** The ids of the household's lost pets, from the emergency cards synced to this device. */
export function useLostPetIds() {
  const { emergency } = useServices();
  const householdId = useHouseholdId();
  return useQuery({
    queryKey: ['emergencyCard', householdId, 'lost'],
    queryFn: () => emergency.lostPetIds(householdId),
    enabled: householdId !== '',
  });
}

/**
 * The flags every place that shows a pet draws from. `lost` comes from the emergency cards synced
 * to this device, so it works offline. One query serves every caller; the runtime invalidates
 * `['emergencyCard']` (a prefix) after a write or a pull, which refreshes it. `news` comes from
 * the server's summary (account sessions only): a failed or missing read leaves it as it was, or
 * null, never an error.
 */
export function usePetFlags(petId: string, record?: { data: Record<string, unknown> }): PetFlags {
  const { pets } = useServices();
  const householdId = useHouseholdId();
  // The pet itself: handed in by a caller that has it, else read from the household's pet list
  // (one shared cache entry).
  const petList = useQuery({
    queryKey: ['pet', householdId],
    queryFn: () => pets.list(householdId),
    enabled: householdId !== '' && record === undefined,
  });
  const data = record?.data ?? petList.data?.find((p) => p.id === petId)?.data;
  const passed = Boolean(data?.archivedAt) && data?.archivedReason === 'deceased';
  const lostIds = useLostPetIds();
  // These observers read on focus and when stale; the 60 s poll belongs to one observer, the
  // app shell's (`useEmergencySummaryPoll`), so one summary GET a minute is sent, not one per pet.
  const summary = useEmergencySummary(false);
  const entry = summary.data?.cards.find((c) => c.petId === petId);
  const news = newsOf(entry);
  if (passed) return { lost: false, news: null, passed: true };
  return { lost: lostIds.data?.includes(petId) ?? false, news, passed: false };
}
