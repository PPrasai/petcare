import { instantToLocalDate } from '@petcare/domain';
import type { StoredRecord } from '../../application/ports/record-store';
import type { ActivityEntry } from '../../application/activity';
import type { MessageKey } from '../../i18n/en';
import { t } from '../../i18n/t';
import { amountText, amountTextOf } from '../log/quantity';
import { dateText, timeText } from './when';

/** The line of text of one entry. */
export function activityText(e: ActivityEntry): string {
  switch (e.kind) {
    case 'meal':
      return t('activity.meal', {
        food: e.food,
        amount:
          e.quantity !== undefined && e.unit
            ? t('activity.meal.amount', { amount: amountText(e.quantity, e.unit) })
            : '',
      });
    case 'walk':
      return t('activity.walk', { count: e.minutes });
    case 'grooming':
      return t('activity.grooming', {
        tasks: e.tasks.map((x) => t(`log.groom.task.${x}` as MessageKey)).join(', '),
        note: e.note ? t('activity.grooming.note', { note: e.note }) : '',
      });
    case 'medication':
      return t('activity.med', {
        name: e.name,
        route: e.route
          ? t('activity.med.route', { route: t(`log.med.route.${e.route}` as MessageKey) })
          : '',
        dose: e.dose ? t('activity.med.dose', { dose: e.dose }) : '',
      });
    case 'note':
      return e.text;
    case 'done':
      return t(e.skipped ? 'activity.skipped' : 'activity.done', { title: e.title });
  }
}

/** "Today, 6:00 pm" for today, else "Sat, 14 Nov, 6:00 pm". */
export function activityWhen(iso: string, tz: string, now: Date): string {
  return instantToLocalDate(Date.parse(iso), tz) === instantToLocalDate(now.getTime(), tz)
    ? t('activity.today', { time: timeText(iso, tz) })
    : `${dateText(iso, tz)}, ${timeText(iso, tz)}`;
}

/**
 * A meal or a preset as one phrase: "Kibble, 120 g", or "Kibble" when it has no amount
 * (INC-petcare-002 Q1 f). `data` is a careLog meal's or a mealPreset's data.
 */
export function mealText(data: Record<string, unknown>): string {
  const amount = amountTextOf(data);
  return t('feeding.meal', {
    food: String(data.foodName ?? ''),
    amount: amount === undefined ? '' : t('activity.meal.amount', { amount }),
  });
}

/** The name a delete and its Undo show: "Kibble, 120 g (8:10 AM)". */
export function mealName(data: Record<string, unknown>, tz: string): string {
  return t('feeding.mealName', {
    meal: mealText(data),
    time: timeText(String(data.occurredAt ?? ''), tz),
  });
}

/**
 * The "Last fed" line (Q2 a): "Last fed: Today, 8:10 AM · Kibble, 120 g · Sita", or "No meals
 * logged yet". `who` is already resolved ("You" or the member's name, as Recent activity).
 */
export function lastFedText(
  last: StoredRecord | undefined,
  ctx: { tz: string; now: Date; who: string },
): string {
  if (!last) return t('feeding.notFed');
  return t('feeding.lastFed', {
    when: activityWhen(String(last.data.occurredAt ?? ''), ctx.tz, ctx.now),
    meal: mealText(last.data),
    who: ctx.who,
  });
}
