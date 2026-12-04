import type { Repositories, UnitOfWork } from '../repositories';
import { toEnvelope } from '../repositories';
import { z } from 'zod';
import { invalid, notFound } from './app-error';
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

/** Scans and finder replies of the active link (CON-petcare-001 EmergencyActivity). */
export interface Activity {
  scanCount: number;
  scans: { at: Date; device: DeviceClass }[];
  replies: {
    id: string;
    at: Date;
    message: string | null;
    contact: string | null;
    location: { lat: number; lng: number; accuracyM?: number } | null;
  }[];
}

/** A scan from the same IP for the same token within this window is not recorded again. */
export const SCAN_DEDUPE_SECONDS = 600;

/** Strings are trimmed; an empty one counts as absent (CON-petcare-001 FinderReply). */
const trimmed = (max: number) =>
  z
    .string()
    .max(max)
    .transform((v) => v.trim() || null);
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
}

const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);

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

  /** Any member who can read the card (owner, caretaker, viewer); non-members get 404. */
  async function readableCard(userId: string, cardId: string) {
    const row = await unitOfWork.repositories.records.find('emergencyCard', cardId);
    if (!row || row.deletedAt) throw notFound();
    await directory.requireMember(userId, row.householdId);
    return row;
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

    /** Scans and replies of the active link, newest first, for every member who can read it. */
    async listActivity(userId: string, cardId: string): Promise<Activity> {
      await readableCard(userId, cardId);
      const { scanCount, scans, replies } =
        await unitOfWork.repositories.emergency.activity(cardId);
      return {
        scanCount,
        scans,
        replies: replies.map((r) => ({
          id: r.id,
          at: r.at,
          message: r.message,
          contact: r.contact,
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

    /** A new token; the old one stops working and its scans and replies are deleted. */
    async createLink(userId: string, cardId: string): Promise<{ url: string; createdAt: Date }> {
      await ownedCard(userId, cardId);
      const token = newLinkToken();
      const sealed = cipher ? cipher.seal(cardId, token) : null;
      const createdAt = await unitOfWork.run((repos) =>
        repos.emergency.replaceToken(cardId, hashToken(token), sealed),
      );
      return { url: urlOf(token), createdAt };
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

    async publicCard(token: string): Promise<PublicCard> {
      const repos = unitOfWork.repositories;
      const { card, pet, petId, visible } = await resolve(repos, token);
      const out: PublicCard = { isLost: card.isLost === true };
      if (out.isLost) {
        out.lostSince = text(card.lostSince);
        out.lostMessage = text(card.lostMessage);
      }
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
