import { en } from '../../i18n/en';
import type { MessageKey } from '../../i18n/en';
import { t } from '../../i18n/t';

/** The label of a condition kind; a kind this bundle does not know reads as "Other". */
export function conditionKindLabel(kind: unknown): string {
  const key = `condition.kind.${String(kind)}`;
  return t((key in en ? key : 'condition.kind.other') as MessageKey);
}
