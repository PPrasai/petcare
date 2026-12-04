import { EMERGENCY_FIELDS } from '@petcare/domain';
import type {
  EmergencyApi,
  EmergencyLink,
  EmergencyActivity,
  EmergencyLinkState,
  FinderReply,
  EmergencySummary,
  PublicEmergencyBoard,
  PublicEmergencyCard,
} from './ports/emergency-api';
import type { RecordStore, StoredRecord } from './ports/record-store';
import { checkRecord, withoutEmptyValues } from './record-checks';

export type EmergencyField = (typeof EMERGENCY_FIELDS)[number];

/** What a new card shows until the owner opts in to more: the pet's face, name and species. */
export const DEFAULT_VISIBLE: EmergencyField[] = ['photo', 'name', 'species'];

export interface EmergencyForm {
  visibleFields: EmergencyField[];
  ownerDisplayName: string;
  ownerPhone: string;
  notes: string;
}

/** The emergency card of a pet and its public link (CAP-14). */
export class EmergencyService {
  constructor(
    private readonly records: RecordStore,
    private readonly api: EmergencyApi,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  /** The pet's live card, if it has one. */
  async get(householdId: string, petId: string): Promise<StoredRecord | null> {
    const cards = await this.records.list('emergencyCard', householdId);
    return cards.find((c) => c.deletedAt === null && c.data.petId === petId) ?? null;
  }

  /** The ids of the pets whose live card is in lost mode, from the cards synced to this device. */
  async lostPetIds(householdId: string): Promise<string[]> {
    const cards = await this.records.list('emergencyCard', householdId);
    return cards
      .filter((c) => c.deletedAt === null && c.data.isLost === true)
      .map((c) => String(c.data.petId));
  }

  /** Creates the card on first save, then updates it. Empty text clears the field. */
  async save(householdId: string, petId: string, form: EmergencyForm): Promise<StoredRecord> {
    const existing = await this.get(householdId, petId);
    const fields = {
      visibleFields: EMERGENCY_FIELDS.filter((f) => form.visibleFields.includes(f)),
      ownerDisplayName: form.ownerDisplayName.trim() || null,
      ownerPhone: form.ownerPhone.trim() || null,
      notes: form.notes.trim() || null,
    };
    if (existing) {
      checkRecord('emergencyCard', { ...existing.data, ...fields });
      return this.records.update('emergencyCard', existing.id, fields);
    }
    const data = withoutEmptyValues({ petId, isLost: false, ...fields });
    checkRecord('emergencyCard', data);
    return this.records.create('emergencyCard', householdId, data);
  }

  /** Lost mode: shown prominently on the public page, with an optional message. */
  async markLost(householdId: string, petId: string, message: string): Promise<StoredRecord> {
    const fields = {
      isLost: true,
      lostSince: this.clock().toISOString(),
      lostMessage: message.trim() || null,
    };
    const existing = await this.get(householdId, petId);
    if (existing) return this.records.update('emergencyCard', existing.id, fields);
    const data = withoutEmptyValues({
      petId,
      visibleFields: DEFAULT_VISIBLE,
      ...fields,
    });
    checkRecord('emergencyCard', data);
    return this.records.create('emergencyCard', householdId, data);
  }

  async markFound(householdId: string, petId: string): Promise<StoredRecord | null> {
    const existing = await this.get(householdId, petId);
    if (!existing) return null;
    return this.records.update('emergencyCard', existing.id, {
      isLost: false,
      lostSince: null,
      lostMessage: null,
    });
  }

  /** Creates or regenerates the public link (the old one stops working). Needs a connection. */
  createLink(cardId: string): Promise<EmergencyLink> {
    return this.api.createLink(cardId);
  }

  /** The active link again (the QR survives a reload); null when there is none. */
  getLink(cardId: string): Promise<EmergencyLinkState | null> {
    return this.api.getLink(cardId);
  }

  revokeLink(cardId: string): Promise<void> {
    return this.api.revokeLink(cardId);
  }

  /** The public page for a token; null for an unknown or revoked link. */
  listActivity(cardId: string): Promise<EmergencyActivity> {
    return this.api.listActivity(cardId);
  }

  createNote(cardId: string, message: string): Promise<{ id: string; at: string }> {
    return this.api.createNote(cardId, message);
  }

  deleteNote(cardId: string, noteId: string): Promise<void> {
    return this.api.deleteNote(cardId, noteId);
  }

  hideReply(cardId: string, replyId: string): Promise<void> {
    return this.api.hideReply(cardId, replyId);
  }

  showReply(cardId: string, replyId: string): Promise<void> {
    return this.api.showReply(cardId, replyId);
  }

  sendReply(token: string, reply: FinderReply): Promise<void> {
    return this.api.sendReply(token, reply);
  }

  publicCard(token: string): Promise<PublicEmergencyCard | null> {
    return this.api.publicCard(token);
  }

  summary(householdId: string): Promise<EmergencySummary> {
    return this.api.summary(householdId);
  }

  markSeen(cardId: string, upTo: string): Promise<void> {
    return this.api.markSeen(cardId, upTo);
  }

  publicBoard(token: string): Promise<PublicEmergencyBoard | null> {
    return this.api.publicBoard(token);
  }
}
