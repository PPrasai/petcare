import { t } from '../../i18n/t';
import { useFormStackStore } from '../../state/form-stack';
import { contactDraft } from '../contacts/ContactForm';
import type { PickerOption } from '../../ui';
import type { FieldSpec } from './RecordForm';

/**
 * The "Given by" / "Vet or clinic" field: a single picker over the household's contacts whose
 * "+ Add new vet" opens the contact form over the form `entryId`, with Name = the query and
 * Role = Vet; the saved contact fills `contactId` there (SPEC-petcare-003 5.10.1, 5.10.3).
 */
export function contactField(entryId: string, label: string, options: PickerOption[]): FieldSpec {
  return {
    name: 'contactId',
    label,
    type: 'picker',
    picker: {
      options,
      noneLabel: t('petForm.unspecified'),
      emptyText: t('contacts.pickEmpty'),
      focusKey: `${entryId}:contactId`,
      addNew: [
        {
          thing: t('picker.thing.vet'),
          onAdd: (query) => {
            useFormStackStore.getState().open(
              'contact',
              {},
              {
                draft: { ...contactDraft({ name: query.trim(), role: 'vet' }) },
                returnTo: { entryId, field: 'contactId', multiple: false },
              },
            );
          },
        },
      ],
    },
  };
}
