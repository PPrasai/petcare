import { z } from 'zod';
import { defineEntity } from '../define-entity';
import { quantity, quantityUnit, shortText, uuid } from '../schemas';

// CON-petcare-003 §2.2: the amount is optional; quantity and quantityUnit are absent or null together.
export const mealPresetData = z
  .strictObject({
    petId: uuid,
    foodName: shortText,
    quantity: quantity.nullable().optional(),
    quantityUnit: quantityUnit.nullable().optional(),
  })
  .refine((d) => (d.quantity == null) === (d.quantityUnit == null), {
    message: 'quantity and quantityUnit go together',
  });

export const mealPreset = defineEntity({
  type: 'mealPreset',
  kind: 'mergeable',
  schema: mealPresetData,
  refs: { petId: 'pet' },
  fileRefs: [],
  parent: 'petId',
  indexes: ['petId'],
});
