import { useQuery } from '@tanstack/react-query';
import { QUANTITY_UNITS } from '@petcare/domain';
import type { QuantityUnit } from '@petcare/domain';
import { useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { InvalidInput } from '../../application/pet-service';
import type { StoredRecord } from '../../application/ports/record-store';
import { t } from '../../i18n/t';
import { Button, EmptyState, Icon, Line, Picker, TextField } from '../../ui';
import { useLogSheet } from '../log/log-sheet';
import { amountText, unitName } from '../log/quantity';
import { useCan, useCanDelete, useHouseholdId } from '../shared/permissions';
import { useSaveFailure } from '../shared/save-failure';
import { useServices } from '../shared/services-context';
import { useFocusInvalid } from '../shared/use-focus-invalid';
import { useToastStore } from '../shared/toast';

/** A preset's food, quantity and unit, edited in place (DIS-petcare-009). */
function PresetEditor({ preset, onDone }: { preset: StoredRecord; onDone: () => void }) {
  const { log } = useServices();
  const food0 = String(preset.data.foodName);
  const [food, setFood] = useState(food0);
  const [quantity, setQuantity] = useState(String(preset.data.quantity));
  const [unit, setUnit] = useState<QuantityUnit>(
    QUANTITY_UNITS.find((u) => u === preset.data.quantityUnit) ?? 'g',
  );
  const [error, setError] = useState<{ field: string } | null>(null);
  const failure = useSaveFailure();
  const form = useRef<HTMLFormElement>(null);
  useFocusInvalid(form, error ?? {});
  const save = async (e: FormEvent) => {
    e.preventDefault();
    failure.clear();
    try {
      await log.updatePreset(preset.id, { food, quantity, unit });
      onDone();
    } catch (err) {
      if (err instanceof InvalidInput) setError({ field: err.path });
      else failure.fail(err);
    }
  };
  return (
    <li className="presetedit">
      <form
        ref={form}
        aria-label={t('feeding.editLabel', { food: food0 })}
        onSubmit={(e) => void save(e)}
        noValidate
      >
        <TextField
          label={t('log.meal.food')}
          value={food}
          onChange={(e) => setFood(e.target.value)}
          error={error?.field === 'foodName' ? t('form.invalid') : undefined}
        />
        <div className="row2">
          <TextField
            label={t('log.meal.quantity')}
            type="number"
            inputMode="decimal"
            step="any"
            min="0"
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
            error={error?.field === 'quantity' ? t('form.invalid') : undefined}
          />
          <Picker
            label={t('log.meal.unit')}
            focusKey="meal-preset-unit"
            value={unit}
            onChange={(v) => {
              if (typeof v === 'string') setUnit(v as QuantityUnit);
            }}
            emptyText=""
            options={QUANTITY_UNITS.map((u) => ({ value: u, label: unitName(u, 2) }))}
          />
        </div>
        {failure.view}
        <div className="row2">
          <Button type="button" variant="secondary" onClick={onDone}>
            {t('ui.cancel')}
          </Button>
          <Button type="submit">{t('feeding.save')}</Button>
        </div>
      </form>
    </li>
  );
}

/** The Feeding disclosure's presets: the usual meals of one pet, editable, removable, and a way to log one. */
export function MealPresets({ petId, petName }: { petId: string; petName: string }) {
  const { log } = useServices();
  const show = useToastStore((s) => s.show);
  const householdId = useHouseholdId();
  const canDelete = useCanDelete('mealPreset');
  const canUpdate = useCan('update', 'mealPreset');
  const [editing, setEditing] = useState<string | null>(null);
  const sheet = useLogSheet();
  const presets = useQuery({
    queryKey: ['mealPreset', householdId, { petId }],
    queryFn: () => log.presets(householdId, petId),
    enabled: householdId !== '',
  });
  const rows = presets.data ?? [];

  return (
    <>
      {presets.data && rows.length === 0 ? <EmptyState>{t('feeding.empty')}</EmptyState> : null}
      {rows.length > 0 ? (
        <ul aria-label={t('feeding.presetsLabel')}>
          {rows.map((p) => {
            const food = String(p.data.foodName);
            if (editing === p.id) {
              return <PresetEditor key={p.id} preset={p} onDone={() => setEditing(null)} />;
            }
            return (
              <Line
                key={p.id}
                testId="meal-preset-row"
                title={food}
                sub={amountText(Number(p.data.quantity), String(p.data.quantityUnit))}
                actions={
                  canUpdate || canDelete(p.createdBy) ? (
                    <>
                      {canUpdate ? (
                        <button
                          type="button"
                          className="linkbtn"
                          aria-label={t('feeding.editLabel', { food })}
                          onClick={() => setEditing(p.id)}
                        >
                          {t('feeding.edit')}
                        </button>
                      ) : null}
                      {canDelete(p.createdBy) ? (
                        <button
                          type="button"
                          className="linkbtn"
                          aria-label={t('feeding.removeLabel', { food })}
                          onClick={() =>
                            void log
                              .removePreset(p.id)
                              .catch(() => show(t('form.deleteFailed', { name: food })))
                          }
                        >
                          {t('feeding.remove')}
                        </button>
                      ) : null}
                    </>
                  ) : null
                }
              />
            );
          })}
        </ul>
      ) : null}
      <button
        type="button"
        className="linkbtn"
        aria-label={t('feeding.logMealLabel', { name: petName })}
        onClick={() => sheet.open({ petId, kind: 'meal' })}
      >
        <Icon name="plus" /> {t('feeding.logMeal')}
      </button>
    </>
  );
}
