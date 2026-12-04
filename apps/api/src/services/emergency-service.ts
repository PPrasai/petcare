import type { Repositories, UnitOfWork } from '../repositories';
import type { SummaryRow } from '../repositories/emergency-repository';
import { toEnvelope } from '../repositories';
import { z } from 'zod';
import { AppError, invalid, notFound } from './app-error';
import { deviceClass } from './device-class';
import type { DeviceClass } from './device-class';
import { hashToken, isLinkToken, newLinkToken, sha256 } from './invite-codes';
import type { createMembershipDirectory } from './membership-directory';
import type { HouseholdFiles, Limiter, LinkCipher, PushPayload, PushSender } from './ports';

export interface EmergencyServiceDeps {
  unitOfWork: UnitOfWork;
  directory: ReturnType<typeof createMembershipDirectory>;
  files: HouseholdFiles;
  clock: () => Date;
  appOrigin: string;
  /** Seals the token so the QR shows again; null without EMERGENCY_LINK_KEY (shown once). */
  cipher: LinkCipher | null;
  /** The rate-limit store: it holds the 10-minute scan de-duplication keys, never Postgres. */
  limiter: Limiter;
  sender: PushSender;
  newId: () => string;
}

/** Scans, finder replies and notes of the active link (CON-petcare-001 EmergencyActivity). */
export interface Activity {
  scanCount: number;
  scans: { at: Date; device: DeviceClass }[];
  replies: {
    id: string;
    at: Date;
    message: string | null;
    contact: string | null;
    location: { lat: number; lng: number; accuracyM?: number } | null;
    hidden: boolean;
  }[];
  notes: { id: string; at: Date; message: string }[];
}

/** One message on the public board: no author, contact, location, device or id. */
export interface BoardEntry {
  kind: 'household' | 'finder';
  at: Date;
  message: string;
}

/** A scan from the same IP for the same token within this window is not recorded again. */
export const SCAN_DEDUPE_SECONDS = 600;

/** Strings are trimmed; an empty one counts as absent (CON-petcare-001 FinderReply). */
const trimmed = (max: number) =>
  z
    .string()
    .max(max)
    .transform((v) => v.trim() || null);
const noteInput = z.strictObject({
  // The contract caps the raw message at 500 code points (JSON Schema maxLength and Postgres
  // char_length both count code points, not UTF-16 units); empty after trimming is also invalid.
  message: z
    .string()
    .refine((v) => [...v].length <= 500)
    .transform((v) => v.trim())
    .refine((v) => v.length > 0),
});
const seenInput = z.strictObject({ upTo: z.iso.datetime({ offset: true }) });
const finderReply = z.strictObject({
  message: trimmed(500).optional(),
  contact: trimmed(100).optional(),
  location: z
    .strictObject({
      lat: z.number().min(-90).max(90),
      lng: z.number().min(-180).max(180),
      accuracyM: z.number().min(0).max(100_000).optional(),
    })
    .optional(),
});

/** The device label of a scan push (SPEC-petcare-003 5.6.4, the same words as the app). */
const DEVICE_LABEL: Record<DeviceClass, string> = {
  android: 'Android phone',
  iphone: 'iPhone',
  ipad: 'iPad',
  desktop: 'Computer',
  other: 'Unknown device',
};

/** "14:05" in the member's time zone; UTC if the zone is unknown. */
function clockTime(at: Date, timeZone: string): string {
  const format = (zone: string) =>
    new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZone: zone,
    }).format(at);
  try {
    return format(timeZone);
  } catch {
    return format('UTC');
  }
}

/** The card's active link; `url` is null when it cannot be shown again (CON-003 2.7.1). */
export interface LinkState {
  url: string | null;
  createdAt: Date;
}

/** The board-only read: the board and the lost flag (CON-petcare-001 PublicEmergencyBoard). */
export interface PublicBoard {
  isLost: boolean;
  lostSince?: string | null;
  lostMessage?: string | null;
  board: BoardEntry[];
}

/** The public card: `isLost` always, everything else only if the owner switched it on. */
export interface PublicCard {
  isLost: boolean;
  lostSince?: string | null;
  lostMessage?: string | null;
  hasPhoto?: boolean;
  name?: string;
  species?: string;
  breed?: string | null;
  colour?: string | null;
  markings?: string | null;
  microchipId?: string | null;
  allergies?: string[];
  conditions?: string[];
  medications?: string[];
  ownerDisplayName?: string | null;
  ownerPhone?: string | null;
  notes?: string | null;
  board: BoardEntry[];
}

const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);

/**
 * A new token for the card (hash, ciphertext when keyed, scan notice reset); its scans, replies
 * and notes go in the same transaction. Shared by createEmergencyLink and cli regenerate-links.
 * With `existingOnly` (the CLI) a card whose link is gone is skipped and null is returned, so a
 * revoked link is never resurrected.
 */
export async function regenerateLink(
  unitOfWork: UnitOfWork,
  cipher: LinkCipher | null,
  cardId: string,
  existingOnly = false,
): Promise<{ token: string; createdAt: Date } | null> {
  const token = newLinkToken();
  const sealed = cipher ? cipher.seal(cardId, token) : null;
  const createdAt = await unitOfWork.run((repos) =>
    existingOnly
      ? repos.emergency.replaceExistingToken(cardId, hashToken(token), sealed)
      : repos.emergency.replaceToken(cardId, hashToken(token), sealed),
  );
  return createdAt ? { token, createdAt } : null;
}

/**
 * Operator command (CON-003 2.7.5): regenerates every card's link, lost or not, one transaction
 * per card, no push. Returns the count only; tokens never leave this function.
 */
export async function regenerateAllLinks(
  unitOfWork: UnitOfWork,
  cipher: LinkCipher | null,
): Promise<number> {
  const cardIds = await unitOfWork.repositories.emergency.cardsWithLink();
  let regenerated = 0;
  for (const cardId of cardIds) {
    if (await regenerateLink(unitOfWork, cipher, cardId, true)) regenerated++;
  }
  return regenerated;
}

/** The emergency card's public link and the minimal page behind it (CAP-14, AS I-08). */
export function createEmergencyService(deps: EmergencyServiceDeps) {
  const { unitOfWork, directory, files, clock, appOrigin, cipher, limiter, sender, newId } = deps;
  const urlOf = (token: string) => `${appOrigin}/e/${token}`;

  /** Owner-only access to a live card; non-members get 404, other members 403. */
  async function ownedCard(userId: string, cardId: string) {
    const row = await unitOfWork.repositories.records.find('emergencyCard', cardId);
    if (!row || row.deletedAt) throw notFound();
    await directory.requireRole(userId, row.householdId, ['owner']);
    return row;
  }

  /**
   * Message-board access (CON-003 2.7.6): the card (404), then owner or caretaker (403 for a
   * viewer). It has its own check because caretakers cannot update the card itself.
   */
  async function boardCard(userId: string, cardId: string) {
    const row = await unitOfWork.repositories.records.find('emergencyCard', cardId);
    if (!row || row.deletedAt) throw notFound();
    await directory.requireRole(userId, row.householdId, ['owner', 'caretaker']);
    return row;
  }

  async function regenerate(cardId: string): Promise<{ url: string; createdAt: Date }> {
    const { token, createdAt } = (await regenerateLink(unitOfWork, cipher, cardId)) as {
      token: string;
      createdAt: Date;
    };
    return { url: urlOf(token), createdAt };
  }

  /** Any member who can read the card (owner, caretaker, viewer); non-members get 404. */
  async function readableCard(userId: string, cardId: string) {
    const row = await unitOfWork.repositories.records.find('emergencyCard', cardId);
    if (!row || row.deletedAt) throw notFound();
    await directory.requireMember(userId, row.householdId);
    return row;
  }

  /** `isLost`, the lost note and the board: what the card GET and the board GET share. */
  async function boardOf(
    repos: Repositories,
    cardId: string,
    card: Record<string, unknown>,
  ): Promise<PublicBoard> {
    const board = (await repos.emergency.board(cardId)).map(({ kind, at, message }) => ({
      kind,
      at,
      message,
    }));
    const out: PublicBoard = { isLost: card.isLost === true, board };
    if (out.isLost) {
      out.lostSince = text(card.lostSince);
      out.lostMessage = text(card.lostMessage);
    }
    return out;
  }

  /** The live card, its live pet, and the visible-field set behind a token. */
  async function resolve(repos: Repositories, token: string) {
    if (!isLinkToken(token)) throw notFound();
    const cardId = await repos.emergency.cardOfToken(hashToken(token));
    if (!cardId) throw notFound();
    const cardRow = await repos.records.find('emergencyCard', cardId);
    if (!cardRow || cardRow.deletedAt) throw notFound();
    const card = toEnvelope('emergencyCard', cardRow).data;
    const petRow = await repos.records.find('pet', String(card.petId));
    if (!petRow || petRow.deletedAt) throw notFound();
    const pet = toEnvelope('pet', petRow).data;
    const fields = Array.isArray(card.visibleFields) ? (card.visibleFields as string[]) : [];
    return {
      cardId,
      card,
      pet,
      petId: petRow.id,
      householdId: petRow.householdId,
      visible: new Set(fields),
    };
  }

  /**
   * Immediate web push to every member of the household with push on (not filtered by
   * pushTypes, CON-003 2.7.4). A gone subscription is removed, as the dispatcher does.
   */
  async function notifyHousehold(
    repos: Repositories,
    householdId: string,
    payload: (timeZone: string) => PushPayload,
  ): Promise<void> {
    for (const member of await repos.households.listMembers(householdId)) {
      const prefs = await repos.preferences.get(member.userId);
      if (!prefs.pushEnabled) continue;
      const message = payload(prefs.timeZone);
      for (const subscription of await repos.notifications.subscriptionsOf(member.userId)) {
        const outcome = await sender.send(subscription, message);
        if (!outcome.ok && outcome.gone) {
          await repos.notifications.deleteSubscriptionByEndpoint(subscription.endpoint);
        }
      }
    }
  }

  return {
    /**
     * Records that the public card was opened (CON-003 2.7.2), at most once per IP and token in
     * 10 minutes. Called after the response is sent. Only the time and a device class are kept.
     */
    async recordScan(token: string, ip: string, userAgent: string | undefined): Promise<void> {
      const repos = unitOfWork.repositories;
      const { cardId, petId, pet, householdId } = await resolve(repos, token);
      const key = sha256(Buffer.concat([Buffer.from(ip), hashToken(token)])).toString('hex');
      const { count } = await limiter.hit(`escan:${key}`, SCAN_DEDUPE_SECONDS);
      if (count > 1) return;
      const device = deviceClass(userAgent);
      const at = clock();
      const notify = await unitOfWork.run(async (tx) => {
        await tx.emergency.insertScan({ id: newId(), cardId, at, device });
        return tx.emergency.claimScanNotice(cardId, at);
      });
      if (!notify) return;
      const name = String(pet.name);
      await notifyHousehold(repos, householdId, (timeZone) => ({
        title: `Someone opened ${name}'s tag`,
        body: `${DEVICE_LABEL[device]} · ${clockTime(at, timeZone)}`,
        url: `/emergency?pet=${petId}`,
        tag: `emergency-scan-${petId}`,
      }));
    },

    /** Scans, replies and notes of the active link, newest first, for every member who can read it. */
    async listActivity(userId: string, cardId: string): Promise<Activity> {
      await readableCard(userId, cardId);
      const { scanCount, scans, replies, notes } =
        await unitOfWork.repositories.emergency.activity(cardId);
      return {
        scanCount,
        scans,
        notes,
        replies: replies.map((r) => ({
          id: r.id,
          at: r.at,
          message: r.message,
          contact: r.contact,
          hidden: r.hidden,
          location:
            r.lat === null || r.lng === null
              ? null
              : {
                  lat: Number(r.lat),
                  lng: Number(r.lng),
                  ...(r.accuracyM === null ? {} : { accuracyM: r.accuracyM }),
                },
        })),
      };
    },

    /** A finder's optional message, contact and location, sent to the household (2.7.3). */
    async reply(token: string, body: unknown): Promise<void> {
      const parsed = finderReply.safeParse(body);
      if (!parsed.success) throw invalid('not a valid finder reply');
      const { message = null, contact = null, location } = parsed.data;
      if (message === null && contact === null && !location) {
        throw invalid('add a message, a contact or a location');
      }
      const repos = unitOfWork.repositories;
      const { cardId, petId, pet, householdId } = await resolve(repos, token);
      await repos.emergency.insertReply({
        id: newId(),
        cardId,
        at: clock(),
        message,
        contact,
        lat: location?.lat ?? null,
        lng: location?.lng ?? null,
        accuracyM: location?.accuracyM ?? null,
      });
      const name = String(pet.name);
      // SPEC-petcare-003 5.6.4 (DIS-petcare-011): the message's first 80 characters; without a
      // message, what the finder did send.
      const body80 = message
        ? message.slice(0, 80)
        : location && contact
          ? 'Location and contact shared'
          : location
            ? 'Location shared'
            : 'Contact shared';
      await notifyHousehold(repos, householdId, () => ({
        title: `${name}'s finder sent a message`,
        body: body80,
        url: `/emergency?pet=${petId}`,
        tag: `emergency-reply-${petId}`,
      }));
    },

    /** A new token; the old one stops working and its scans, replies and notes are deleted. */
    async createLink(userId: string, cardId: string): Promise<{ url: string; createdAt: Date }> {
      await ownedCard(userId, cardId);
      return regenerate(cardId);
    },

    /** Leaves a household note on the link's public board; returns its id and time. */
    async createNote(
      userId: string,
      cardId: string,
      body: unknown,
    ): Promise<{ id: string; at: Date }> {
      await boardCard(userId, cardId);
      const parsed = noteInput.safeParse(body);
      if (!parsed.success) throw invalid('not a valid note');
      const message = parsed.data.message;
      const row = { id: newId(), cardId, authorUserId: userId, message, at: clock() };
      const outcome = await unitOfWork.run((repos) => repos.emergency.insertNote(row));
      if (outcome === 'noLink') throw notFound();
      if (outcome === 'full') {
        throw new AppError('boardFull', 409, 'the board already has 50 household notes');
      }
      return { id: row.id, at: row.at };
    },

    async deleteNote(userId: string, cardId: string, noteId: string): Promise<void> {
      await boardCard(userId, cardId);
      if (!(await unitOfWork.repositories.emergency.deleteNote(cardId, noteId))) throw notFound();
    },

    /** Hides (or shows again) a finder's message on the public board. Idempotent. */
    async setReplyHidden(
      userId: string,
      cardId: string,
      replyId: string,
      hidden: boolean,
    ): Promise<void> {
      await boardCard(userId, cardId);
      if (!(await unitOfWork.repositories.emergency.setReplyHidden(cardId, replyId, hidden))) {
        throw notFound();
      }
    },

    /** The active link again, for every member who can read the card; 404 when there is none. */
    async getLink(userId: string, cardId: string): Promise<LinkState> {
      await readableCard(userId, cardId);
      const stored = await unitOfWork.repositories.emergency.linkOf(cardId);
      if (!stored) throw notFound();
      // No key, another key, or a link made before v0.6.0: active, but not viewable.
      const token =
        cipher && stored.tokenCiphertext ? cipher.open(cardId, stored.tokenCiphertext) : null;
      return { url: token ? urlOf(token) : null, createdAt: stored.createdAt };
    },

    async revokeLink(userId: string, cardId: string): Promise<void> {
      await ownedCard(userId, cardId);
      await unitOfWork.run((repos) => repos.emergency.deleteToken(cardId));
    },

    /**
     * For each card of the household with an active link, what is new for the caller since they
     * last saw it (CON-003 2.7.7). Any member; a non-member gets 404.
     */
    async summary(userId: string, householdId: string): Promise<SummaryRow[]> {
      await directory.requireMember(userId, householdId);
      return unitOfWork.repositories.emergency.summary(householdId, userId);
    },

    /**
     * Records that the caller has seen the card's link activity up to `upTo` (CON-003 2.7.7).
     * Checks: the card (404), then the link (404). The cap is the service clock, not the database's.
     */
    async markSeen(userId: string, cardId: string, body: unknown): Promise<void> {
      await readableCard(userId, cardId);
      const parsed = seenInput.safeParse(body);
      if (!parsed.success) throw invalid('upTo must be a date-time', '/upTo');
      const repos = unitOfWork.repositories;
      if (!(await repos.emergency.linkOf(cardId))) throw notFound();
      await repos.emergency.markSeen(cardId, userId, new Date(parsed.data.upTo), clock());
    },

    /**
     * The board and lost flag only (CON-003 2.7.6, v0.4.0): the same data the card GET carries.
     * It records no scan and sends no push.
     */
    async publicBoard(token: string): Promise<PublicBoard> {
      const repos = unitOfWork.repositories;
      const { cardId, card } = await resolve(repos, token);
      return boardOf(repos, cardId, card);
    },

    async publicCard(token: string): Promise<PublicCard> {
      const repos = unitOfWork.repositories;
      const { cardId, card, pet, petId, visible } = await resolve(repos, token);
      // The board is read before the response; the scan follows it (CON-003 2.7.6).
      const out: PublicCard = await boardOf(repos, cardId, card);
      if (visible.has('photo')) out.hasPhoto = typeof pet.photoFileId === 'string';
      if (visible.has('name')) out.name = String(pet.name);
      if (visible.has('species')) out.species = String(pet.speciesOther ?? pet.species);
      for (const key of ['breed', 'colour', 'markings', 'microchipId'] as const) {
        if (visible.has(key)) out[key] = text(pet[key]);
      }
      if (visible.has('ownerDisplayName')) out.ownerDisplayName = text(card.ownerDisplayName);
      if (visible.has('ownerPhone')) out.ownerPhone = text(card.ownerPhone);
      if (visible.has('notes')) out.notes = text(card.notes);
      if (visible.has('allergies') || visible.has('conditions') || visible.has('medications')) {
        const health = await repos.emergency.healthNames(petId);
        const today = clock().toISOString().slice(0, 10);
        if (visible.has('allergies')) out.allergies = health.allergies;
        if (visible.has('conditions')) out.conditions = health.conditions;
        if (visible.has('medications')) {
          out.medications = health.medications
            .filter((m) => m.endOn === null || m.endOn >= today)
            .map((m) => m.name);
        }
      }
      return out;
    },

    /** The pet's photo, only while "photo" is switched on. */
    async publicPhoto(token: string): Promise<{ bytes: Buffer; mimeType: string }> {
      const repos = unitOfWork.repositories;
      const { pet, householdId, visible } = await resolve(repos, token);
      if (!visible.has('photo') || typeof pet.photoFileId !== 'string') throw notFound();
      const file = await repos.files.find(pet.photoFileId);
      if (!file || file.householdId !== householdId) throw notFound();
      if (!file.mimeType.startsWith('image/')) throw notFound();
      const bytes = await files.read(file.householdId, file.id);
      if (!bytes) throw notFound();
      return { bytes, mimeType: file.mimeType };
    },
  };
}
export type EmergencyService = ReturnType<typeof createEmergencyService>;
