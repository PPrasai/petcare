import { useQuery } from '@tanstack/react-query';
import { QUANTITY_UNITS } from '@petcare/domain';
import type { QuantityUnit } from '@petcare/domain';
import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { amountOf } from '../../application/meals';
import { InvalidInput } from '../../application/pet-service';
import { PresetExists } from '../../application/log-service';
import type { StoredRecord } from '../../application/ports/record-store';
import { t } from '../../i18n/t';
import { Button, EmptyState, Icon, Line, Picker, SectionHeader, TextField } from '../../ui';
import { usePresence } from '../../ui/use-presence';
import { amountText, unitName } from '../log/quantity';
import { useCan, useCanDelete, useHouseholdId } from '../shared/permissions';
import { useRemoval } from '../shared/removal';
import { useSaveFailure } from '../shared/save-failure';
import { useServices } from '../shared/services-context';
import { useFocusInvalid } from '../shared/use-focus-invalid';

type PresetError = { field: 'foodName' | 'quantity'; exists?: boolean };

/**
 * A preset's food, quantity and unit, in place: edits `preset` (DIS-petcare-009), or adds one for
 * `petId` when no preset is given (INC-petcare-002 Q1 b). An empty quantity is a food-only preset.
 */
function PresetEditor({
  preset,
  petId,
  petName,
  onDone,
}: {
  preset?: StoredRecord;
  petId: string;
  petName: string;
  onDone: () => void;
}) {
  const { log } = useServices();
  const householdId = useHouseholdId();
  const amount = preset ? amountOf(preset.data) : undefined;
  const food0 = preset ? String(preset.data.foodName) : '';
  const [food, setFood] = useState(food0);
  const [quantity, setQuantity] = useState(amount ? String(amount.quantity) : '');
  const [unit, setUnit] = useState<QuantityUnit>(
    QUANTITY_UNITS.find((u) => u === amount?.unit) ?? 'g',
  );
  const [error, setError] = useState<PresetError | null>(null);
  const failure = useSaveFailure();
  const form = useRef<HTMLFormElement>(null);
  const foodField = useRef<HTMLInputElement>(null);
  useFocusInvalid(form, error ?? {});
  // The editor opens on its first field (UQ-10).
  useEffect(() => foodField.current?.focus(), []);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    failure.clear();
    setError(null);
    try {
      if (preset) await log.updatePreset(preset.id, { food, quantity, unit });
      else await log.addPreset(householdId, { petId, food, quantity, unit });
      onDone();
    } catch (err) {
      if (err instanceof InvalidInput && (err.path === 'foodName' || err.path === 'quantity')) {
        setError({ field: err.path, ...(err instanceof PresetExists ? { exists: true } : {}) });
      } else failure.fail(err);
    }
  };
  return (
    <li className="presetedit">
      <form
        ref={form}
        aria-label={preset ? t('feeding.editLabel', { food: food0 }) : t('feeding.addPreset')}
        onSubmit={(e) => void save(e)}
        noValidate
      >
        <TextField
          ref={foodField}
          label={t('log.meal.food')}
          autoComplete="off"
          placeholder={t('log.meal.foodPlaceholder', { name: petName })}
          value={food}
          onChange={(e) => setFood(e.target.value)}
          error={
            error?.field === 'foodName'
              ? t(error.exists ? 'feeding.presetExists' : 'form.invalid')
              : undefined
          }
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
            focusKey={preset ? 'meal-preset-unit' : 'meal-preset-add-unit'}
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

/** The Feeding card's presets: the usual meals of one pet, added, edited and removed in place. */
export function MealPresets({ petId, petName }: { petId: string; petName: string }) {
  const { log } = useServices();
  const householdId = useHouseholdId();
  const canDelete = useCanDelete('mealPreset');
  const canUpdate = useCan('update', 'mealPreset');
  const canCreate = useCan('create', 'mealPreset');
  const remove = useRemoval();
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const presets = useQuery({
    queryKey: ['mealPreset', householdId, { petId }],
    queryFn: () => log.presets(householdId, petId),
    enabled: householdId !== '',
  });
  const rows = presets.data ?? [];
  const presence = usePresence(rows, (p) => p.id);
  // The control that opened the editor that just closed: focus goes back to it (UQ-10).
  const opener = useRef<string | null>(null);
  useEffect(() => {
    const key = opener.current;
    if (key === null || editing !== null || adding) return;
    opener.current = null;
    root.current?.querySelector<HTMLElement>(`[data-preset-opener="${key}"]`)?.focus();
  }, [editing, adding, presets.data]);
  const openEdit = (id: string) => {
    opener.current = id;
    setEditing(id);
  };
  const openAdd = () => {
    opener.current = 'add';
    setAdding(true);
  };

  return (
    <div className="mealsec" ref={root}>
      <SectionHeader title={t('feeding.presets')} level={3} />
      <p className="muted">{t('feeding.body')}</p>
      {presets.data && presence.rows.length === 0 && !adding ? (
        <EmptyState>{t('feeding.empty')}</EmptyState>
      ) : null}
      {presence.rows.length > 0 || adding ? (
        <ul aria-label={t('feeding.presetsLabel')} {...presence.listProps}>
          {presence.rows.map(({ item: p }) => {
            const food = String(p.data.foodName);
            if (editing === p.id) {
              return (
                <PresetEditor
                  key={p.id}
                  preset={p}
                  petId={petId}
                  petName={petName}
                  onDone={() => setEditing(null)}
                />
              );
            }
            const amount = amountOf(p.data);
            return (
              <Line
                key={p.id}
                testId="meal-preset-row"
                title={food}
                sub={amount ? amountText(amount.quantity, amount.unit) : undefined}
                actions={
                  canUpdate || canDelete(p.createdBy) ? (
                    <>
                      {canUpdate ? (
                        <button
                          type="button"
                          className="linkbtn"
                          aria-label={t('feeding.editLabel', { food })}
                          data-preset-opener={p.id}
                          onClick={() => openEdit(p.id)}
                        >
                          {t('feeding.edit')}
                        </button>
                      ) : null}
                      {canDelete(p.createdBy) ? (
                        <button
                          type="button"
                          className="linkbtn"
                          aria-label={t('feeding.removeLabel', { food })}
                          onClick={() => void remove(p, t('feeding.presetName', { food }))}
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
          {adding ? (
            <PresetEditor petId={petId} petName={petName} onDone={() => setAdding(false)} />
          ) : null}
        </ul>
      ) : null}
      {canCreate && !adding ? (
        <button
          type="button"
          className="linkbtn"
          aria-label={t('feeding.addPresetLabel', { name: petName })}
          data-preset-opener="add"
          onClick={openAdd}
        >
          <Icon name="plus" /> {t('feeding.addPreset')}
        </button>
      ) : null}
    </div>
  );
}
