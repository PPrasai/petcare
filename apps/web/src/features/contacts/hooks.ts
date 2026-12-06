import { useQuery } from '@tanstack/react-query';
import type { MessageKey } from '../../i18n/en';
import { t } from '../../i18n/t';
import type { PickerOption } from '../../ui';
import { useHouseholdId } from '../shared/permissions';
import { useServices } from '../shared/services-context';

/** The household's contacts, kept fresh by the local-write invalidation. */
export function useContacts() {
  const { contacts } = useServices();
  const householdId = useHouseholdId();
  return useQuery({
    queryKey: ['contact', householdId],
    queryFn: () => contacts.list(householdId),
    enabled: householdId !== '',
  });
}

/** The household's contacts as picker options (SPEC-petcare-003 5.10.1). */
export function useContactOptions(): PickerOption[] {
  const { data } = useContacts();
  return (data ?? []).map((c) => ({
    value: c.id,
    label: String(c.data.name),
    detail: t(`contacts.role.${String(c.data.role)}` as MessageKey),
  }));
}

/** The name of a contact by id, or null. */
export function useContactName(id: unknown): string | null {
  const { data } = useContacts();
  if (typeof id !== 'string') return null;
  const found = data?.find((c) => c.id === id);
  return found ? String(found.data.name) : null;
}
