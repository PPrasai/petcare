import type { QuantityUnit } from '@petcare/domain';
import { QUANTITY_UNITS } from '@petcare/domain';
import { amountOf } from '../../application/meals';
import { en } from '../../i18n/en';
import type { MessageKey } from '../../i18n/en';
import type { PluralBase } from '../../i18n/t';
import { t, tn } from '../../i18n/t';

/** "pouch" or "pouches", "g" for grams: the unit as it reads next to `quantity`. */
export function unitName(unit: string, quantity: number): string {
  if (`qty.unit.${unit}.other` in en) return tn(`qty.unit.${unit}` as PluralBase, quantity);
  return t(`qty.unit.${unit}` as MessageKey);
}

/** "300 g", "1 pouch". */
export const amountText = (quantity: number, unit: string): string =>
  t('qty.amount', { value: quantity, unit: unitName(unit, quantity) });

/**
 * The amount of a meal or a preset, only when `quantity` is a number (INC-petcare-002 Q1 f). It is
 * defined once, in `application/meals.ts` (the application layer may not import features, and
 * it needs the rule too), and read here by every screen.
 */
export { amountOf } from '../../application/meals';

/** "300 g" for a record that has an amount, else `undefined`. */
export function amountTextOf(data: Record<string, unknown>): string | undefined {
  const amount = amountOf(data);
  return amount ? amountText(amount.quantity, amount.unit) : undefined;
}

const storageKey = (userId: string) => `petcare.mealUnit.${userId}`;

/** The unit last used for a meal on this device, per user (not synced; AS-002 4.2). */
export function rememberedUnit(userId: string): QuantityUnit {
  try {
    const stored = localStorage.getItem(storageKey(userId));
    return QUANTITY_UNITS.find((u) => u === stored) ?? 'g';
  } catch {
    return 'g';
  }
}

export function rememberUnit(userId: string, unit: QuantityUnit): void {
  try {
    localStorage.setItem(storageKey(userId), unit);
  } catch {
    // Storage may be blocked; the unit just is not remembered.
  }
}
