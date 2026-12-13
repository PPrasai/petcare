import type { ConflictStore } from './ports/conflict-store';
import type { HouseholdApi } from './ports/household-api';
import { HouseholdError } from './ports/household-api';
import type { RecordStore } from './ports/record-store';
import type { ConflictItem } from './ports/remote-api';

type AmountPair = { quantity: unknown; quantityUnit: unknown };

/** A meal preset's amount is a pair: quantity and unit are restored together. */
const isAmountHalf = (c: ConflictItem): boolean =>
  c.recordType === 'mealPreset' && (c.field === 'quantity' || c.field === 'quantityUnit');

const isWhole = (pair: AmountPair): boolean =>
  (pair.quantity === null) === (pair.quantityUnit === null);

/** Conflicts: a field two people changed at once. The newer edit won; this can bring back the other. */
export class ConflictService {
  constructor(
    private readonly store: ConflictStore,
    private readonly records: RecordStore,
    private readonly api: HouseholdApi,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  list(householdId: string): Promise<ConflictItem[]> {
    return this.store.list(householdId);
  }

  /** Whether "restore this value" is possible: the conflict names a field of a record that still exists. */
  canRestore(conflict: ConflictItem): boolean {
    return conflict.field !== null && conflict.reason === 'concurrentFieldEdit';
  }

  /**
   * The full check: `canRestore`, and for a meal preset amount half, that the pair to send is not half set
   * (CON-petcare-003 2.2, "Restoring a conflict keeps the pair"). A half set pair can only be dismissed.
   */
  async restorable(conflict: ConflictItem): Promise<boolean> {
    if (!this.canRestore(conflict)) return false;
    if (!isAmountHalf(conflict)) return true;
    return isWhole(await this.pairFor(conflict));
  }

  /**
   * Puts the replaced value back as a normal update (it syncs like any edit), then marks the
   * conflict as seen.
   */
  async restore(conflict: ConflictItem): Promise<void> {
    await this.restoreValue(conflict);
    await this.dismiss(conflict);
  }

  /** The first half of `restore`: puts the replaced value back, without marking the conflict as seen. */
  async restoreValue(conflict: ConflictItem): Promise<void> {
    if (conflict.field === null) throw new Error('conflict has no field to restore');
    if (isAmountHalf(conflict)) {
      const pair = await this.pairFor(conflict);
      // The record may have changed since `restorable` answered: never send half an amount.
      if (!isWhole(pair)) throw new Error('the amount would be half set');
      await this.records.update(conflict.recordType, conflict.recordId, pair);
      await this.markSibling(conflict);
      return;
    }
    await this.records.update(conflict.recordType, conflict.recordId, {
      [conflict.field]: conflict.replacedValue,
    });
  }

  /** The unresolved conflict on the other half: same record, same winner, same clock reading. */
  private async siblingOf(conflict: ConflictItem): Promise<ConflictItem | undefined> {
    const other = conflict.field === 'quantity' ? 'quantityUnit' : 'quantity';
    const all = await this.store.list(conflict.householdId);
    return all.find(
      (c) =>
        c.id !== conflict.id &&
        c.resolvedAt === null &&
        c.reason === 'concurrentFieldEdit' &&
        c.recordType === conflict.recordType &&
        c.recordId === conflict.recordId &&
        c.field === other &&
        c.winningBy === conflict.winningBy &&
        c.createdAt === conflict.createdAt,
    );
  }

  /** Both halves: each from its conflict's replaced value; a half without a conflict from the local record. */
  private async pairFor(conflict: ConflictItem): Promise<AmountPair> {
    const sibling = await this.siblingOf(conflict);
    const local = sibling
      ? undefined
      : ((await this.records.get(conflict.recordType, conflict.recordId))?.data ?? {});
    const half = (field: 'quantity' | 'quantityUnit'): unknown => {
      if (conflict.field === field) return conflict.replacedValue ?? null;
      return sibling ? (sibling.replacedValue ?? null) : (local?.[field] ?? null);
    };
    return { quantity: half('quantity'), quantityUnit: half('quantityUnit') };
  }

  /** The restored conflict's pair is marked seen with it. */
  private async markSibling(conflict: ConflictItem): Promise<void> {
    const sibling = await this.siblingOf(conflict);
    if (sibling) await this.dismiss(sibling);
  }

  /** Marks the conflict as seen. The server is told when it can be reached. */
  async dismiss(conflict: ConflictItem): Promise<void> {
    await this.store.markResolved(conflict.id, this.clock().toISOString());
    try {
      await this.api.resolveConflict(conflict.id);
    } catch (error) {
      // Offline or refused: the local mark is enough for this device.
      if (!(error instanceof HouseholdError)) throw error;
    }
  }
}
