import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { QUANTITY_UNITS } from '@petcare/domain';
import type { QuantityUnit } from '@petcare/domain';
import { useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { dayGroups, lastFed } from '../../application/meals';
import type { MealDay } from '../../application/meals';
import { InvalidInput } from '../../application/pet-service';
import type { StoredRecord } from '../../application/ports/record-store';
import { t } from '../../i18n/t';
import { useSessionStore } from '../../state/session';
import { Button, Line, Picker, SectionHeader, TextField } from '../../ui';
import { usePresence } from '../../ui/use-presence';
import { usePetMeals } from '../log/CareForms';
import { amountOf, unitName } from '../log/quantity';
import { listSearch } from '../lists/ShortList';
import { lastFedText, mealName, mealText } from '../shared/activity-text';
import { useCanDelete, useHouseholdId } from '../shared/permissions';
import { useSaveFailure } from '../shared/save-failure';
import { useServices } from '../shared/services-context';
import { useToastStore } from '../shared/toast';
import { useFocusInvalid } from '../shared/use-focus-invalid';
import { useNow } from '../shared/use-now';
import { timeText } from '../shared/when';
import { useCareRemoval } from './use-care-removal';

/** The time of day of an instant in the account's zone, as a time field holds it ("08:10"). */
const timeOfDay = (iso: string, tz: string): string =>
  new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: tz,
  }).format(Date.parse(iso));

/** What the saved meal reads as in the toast: its food and, when the field was filled, its amount. */
function savedText(food: string, quantity: string, unit: QuantityUnit): string {
  const amount = quantity.trim() === '' ? undefined : Number(quantity.trim().replace(',', '.'));
  return mealText({
    foodName: food.trim(),
    ...(amount === undefined || !Number.isFinite(amount)
      ? {}
      : { quantity: amount, quantityUnit: unit }),
  });
}

/** A meal's food, quantity, unit and time, edited in place (INC-petcare-002 Q4, Q-I, Q-J). */
function MealEditor({
  meal,
  petName,
  onCancel,
  onSaved,
  onDelete,
}: {
  meal: StoredRecord;
  petName: string;
  onCancel: () => void;
  onSaved: () => void;
  onDelete: () => void;
}) {
  const { log } = useServices();
  const householdId = useHouseholdId();
  const prefs = useSessionStore((s) => s.preferences);
  const show = useToastStore((s) => s.show);
  const amount = amountOf(meal.data);
  const [food, setFood] = useState(String(meal.data.foodName ?? ''));
  const [quantity, setQuantity] = useState(amount ? String(amount.quantity) : '');
  const [unit, setUnit] = useState<QuantityUnit>(
    QUANTITY_UNITS.find((u) => u === amount?.unit) ?? 'g',
  );
  const [time, setTime] = useState(timeOfDay(String(meal.data.occurredAt), prefs.timeZone));
  const [error, setError] = useState<{ field: 'foodName' | 'quantity' } | null>(null);
  const failure = useSaveFailure();
  const form = useRef<HTMLFormElement>(null);
  const foodField = useRef<HTMLInputElement>(null);
  useFocusInvalid(form, error ?? {});
  // The editor opens on its first field (UQ-10).
  useEffect(() => foodField.current?.focus(), []);
  const label = t('feeding.mealEditLabel', {
    meal: mealText(meal.data),
    time: timeText(String(meal.data.occurredAt), prefs.timeZone),
  });
  const save = async (e: FormEvent) => {
    e.preventDefault();
    failure.clear();
    setError(null);
    try {
      const id = await log.editMeal(householdId, meal, { food, quantity, unit, time }, prefs);
      // Nothing changed: the meal was not replaced, so there is nothing to announce (F-07).
      if (id === meal.id) onCancel();
      else {
        show(t('form.saved', { name: savedText(food, quantity, unit) }));
        onSaved();
      }
    } catch (err) {
      if (err instanceof InvalidInput && (err.path === 'foodName' || err.path === 'quantity')) {
        setError({ field: err.path });
      } else failure.fail(err);
    }
  };
  return (
    <li className="presetedit">
      <form ref={form} aria-label={label} onSubmit={(e) => void save(e)} noValidate>
        <TextField
          ref={foodField}
          label={t('log.meal.food')}
          value={food}
          onChange={(e) => setFood(e.target.value)}
          error={error?.field === 'foodName' ? t('log.meal.error', { name: petName }) : undefined}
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
            error={error?.field === 'quantity' ? t('log.meal.quantityError') : undefined}
          />
          <Picker
            label={t('log.meal.unit')}
            focusKey="meal-edit-unit"
            value={unit}
            onChange={(v) => {
              if (typeof v === 'string') setUnit(v as QuantityUnit);
            }}
            emptyText=""
            options={QUANTITY_UNITS.map((u) => ({ value: u, label: unitName(u, 2) }))}
          />
        </div>
        <TextField
          label={t('log.meal.editTime')}
          type="time"
          value={time}
          onChange={(e) => setTime(e.target.value)}
        />
        {failure.view}
        <div className="row2">
          <Button type="button" variant="secondary" onClick={onCancel}>
            {t('ui.cancel')}
          </Button>
          <Button type="submit">{t('log.meal.save')}</Button>
        </div>
        <Button type="button" variant="danger" onClick={onDelete}>
          {t('feeding.mealDelete')}
        </Button>
      </form>
    </li>
  );
}

/** One day's meals: a deleted meal leaves (SPEC-petcare-003 5.12.4). */
function MealDayList({
  title,
  meals,
  row,
}: {
  title: string;
  meals: StoredRecord[];
  row: (meal: StoredRecord, leaving: boolean) => ReactNode;
}) {
  const presence = usePresence(meals, (m) => m.id);
  return (
    <ul aria-label={title} {...presence.listProps}>
      {presence.rows.map(({ item, leaving }) => row(item, leaving))}
    </ul>
  );
}

const DAY_TITLES: Record<MealDay, 'task.tag.today' | 'list.yesterday'> = {
  today: 'task.tag.today',
  yesterday: 'list.yesterday',
};

/**
 * Feeding's Last fed line and its meals: today's and yesterday's, newest first, with See all, an
 * Edit on each meal the user may change and a Delete with Undo inside the editor (INC-petcare-002
 * Q2, Q3, Q4, Q9, Q10).
 */
export function MealsList({ petId, petName }: { petId: string; petName: string }) {
  const { households } = useServices();
  const householdId = useHouseholdId();
  const prefs = useSessionStore((s) => s.preferences);
  const tz = prefs.timeZone;
  const userId = useSessionStore((s) => s.user?.id ?? '');
  const canDelete = useCanDelete('careLog');
  // Focus goes to the restored meal after the toast's Undo (UQ-10); null when the restore failed.
  const undone = useRef<{ id: string | null } | null>(null);
  const [, undoneTick] = useReducer((n: number) => n + 1, 0);
  const removeMeal = useCareRemoval((id) => {
    undone.current = { id };
    undoneTick();
  });
  const meals = usePetMeals(householdId, petId);
  const now = useNow(undefined, meals.data);
  const members = useQuery({
    queryKey: ['members', householdId],
    queryFn: () => households.members(householdId),
    enabled: householdId !== '',
    retry: false,
  });
  const [editing, setEditing] = useState<string | null>(null);
  // The meal deleted from its editor: the editor stays its row until the meal has left the list, so
  // the leaving row is the node that was shown, not a plain row that would replace it and restart the
  // exit (F-33). `gone` is set once the list no longer has it; an Undo that brings it back ends this.
  const [deleted, setDeleted] = useState<{ id: string; gone: boolean } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  // Where focus goes once the list no longer holds `gone` (Q4-f): a meal's Edit, or Log a meal.
  const after = useRef<{ gone: string; focus: string | null } | null>(null);
  // The meal whose editor closed without removing it: focus goes back to its Edit (UQ-10).
  const opener = useRef<string | null>(null);

  const who = (id: string) =>
    id === userId
      ? t('activity.you')
      : (members.data?.find((m) => m.userId === id)?.name ?? t('activity.someone'));

  const all = meals.data ?? [];
  const last = lastFed(all, petId, now);
  const groups = dayGroups(all, petId, now, tz);
  const shownMeals = groups.flatMap((g) => g.meals);
  const days = usePresence(groups, (g) => g.day);
  // Follows the deleted meal through the list's reads, during render (no effect, so no extra pass).
  if (deleted && meals.data) {
    const present = meals.data.some((m) => m.id === deleted.id);
    if (!deleted.gone && !present) setDeleted({ id: deleted.id, gone: true });
    else if (deleted.gone && present) setDeleted(null);
  }

  const logMealButton = () => {
    const card = root.current?.closest('[data-area]') ?? root.current;
    const logMeal = t('feeding.logMealLabel', { name: petName });
    return [...(card?.querySelectorAll<HTMLElement>('button') ?? [])].find(
      (b) => b.getAttribute('aria-label') === logMeal,
    );
  };
  const editButton = (id: string) =>
    root.current?.querySelector<HTMLElement>(`[data-meal-edit="${id}"]`);

  useEffect(() => {
    const pending = after.current;
    if (!pending || !meals.data || meals.data.some((m) => m.id === pending.gone)) return;
    after.current = null;
    (pending.focus ? editButton(pending.focus) : logMealButton())?.focus();
  });

  // After Undo: the restored meal's Edit once it is back, else Log a meal.
  useEffect(() => {
    const back = undone.current;
    if (!back) return;
    // The restored meal is back once the list holds it; until then keep waiting.
    if (back.id !== null && !meals.data?.some((m) => m.id === back.id)) return;
    ((back.id ? editButton(back.id) : null) ?? logMealButton())?.focus();
    undone.current = null;
  });

  // A layout effect: focus moves in the same commit that removes the editor, never via body (UQ-10).
  useLayoutEffect(() => {
    const id = opener.current;
    if (id === null || editing !== null) return;
    opener.current = null;
    root.current?.querySelector<HTMLElement>(`[data-meal-edit="${id}"]`)?.focus();
  }, [editing]);

  /** The next editable meal's id after `meal`, else the previous one's, else none (Q4-f). */
  const neighbour = (meal: StoredRecord): string | null => {
    const editable = shownMeals.filter((m) => canDelete(m.createdBy));
    const i = editable.findIndex((m) => m.id === meal.id);
    return (editable[i + 1] ?? editable[i - 1])?.id ?? null;
  };
  const leave = (meal: StoredRecord) => {
    after.current = { gone: meal.id, focus: neighbour(meal) };
    setEditing(null);
  };
  const remove = async (meal: StoredRecord) => {
    after.current = { gone: meal.id, focus: neighbour(meal) };
    if (await removeMeal(meal, mealName(meal.data, tz))) {
      setDeleted({ id: meal.id, gone: false });
      setEditing(null);
    } else after.current = null;
  };

  return (
    <div className="mealsec" ref={root}>
      {meals.data ? (
        <p className="lastfed">
          {lastFedText(last, { tz, now, who: last ? who(last.createdBy) : '' })}
        </p>
      ) : null}
      {all.length > 0 ? (
        <SectionHeader
          title={t('feeding.meals')}
          level={3}
          aside={
            <Link to="/list" search={listSearch('done', petId)} className="linkbtn">
              {t('home.seeAll')}
            </Link>
          }
        />
      ) : null}
      <div style={{ display: 'contents' }} {...days.listProps}>
        {days.rows.map(({ item: g }) => {
          const title = `${t(DAY_TITLES[g.day])} ${t('list.groupCount', { total: g.meals.length })}`;
          return (
            <section key={g.day} className="mealday">
              <h4>{title}</h4>
              <MealDayList
                title={title}
                meals={g.meals}
                row={(m, leaving) => {
                  const leavingEditor = deleted?.id === m.id && (leaving || !deleted.gone);
                  if (editing === m.id || leavingEditor) {
                    return (
                      <MealEditor
                        key={m.id}
                        meal={m}
                        petName={petName}
                        onCancel={() => {
                          opener.current = m.id;
                          setEditing(null);
                        }}
                        onSaved={() => leave(m)}
                        onDelete={() => void remove(m)}
                      />
                    );
                  }
                  const at = String(m.data.occurredAt);
                  return (
                    <Line
                      key={m.id}
                      testId="meal-row"
                      title={mealText(m.data)}
                      sub={t('activity.sub', { when: timeText(at, tz), who: who(m.createdBy) })}
                      actions={
                        canDelete(m.createdBy) ? (
                          <button
                            type="button"
                            className="linkbtn"
                            data-meal-edit={m.id}
                            aria-label={t('feeding.mealEditLabel', {
                              meal: mealText(m.data),
                              time: timeText(at, tz),
                            })}
                            onClick={() => setEditing(m.id)}
                          >
                            {t('feeding.edit')}
                          </button>
                        ) : null
                      }
                    />
                  );
                }}
              />
            </section>
          );
        })}
      </div>
    </div>
  );
}
