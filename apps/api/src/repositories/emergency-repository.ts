import { and, count, desc, eq, inArray, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import type { Db } from '../db/connection';
import {
  conditions,
  emergencyNotes,
  emergencyReplies,
  emergencyScans,
  emergencySeen,
  emergencyTokens,
  medications,
} from '../db/schema';

export interface PetHealthNames {
  allergies: string[];
  conditions: string[];
  medications: { name: string; endOn: string | null }[];
}

export interface ScanRow {
  at: Date;
  device: 'android' | 'iphone' | 'ipad' | 'desktop' | 'other';
}

export interface ReplyRow {
  id: string;
  at: Date;
  message: string | null;
  contact: string | null;
  lat: number | null;
  lng: number | null;
  accuracyM: number | null;
}

export interface ActivityReplyRow extends ReplyRow {
  hidden: boolean;
}

export interface NoteRow {
  id: string;
  at: Date;
  message: string;
}

/** A finder-facing board holds at most this many entries; a link holds at most this many notes. */
export const BOARD_LIMIT = 50;

/** At most this many scans and replies (and, at BOARD_LIMIT, notes) are listed (CON-petcare-001 EmergencyActivity). */
export const ACTIVITY_LIMIT = 100;
const HOUR_MS = 3_600_000;

export interface SummaryRow {
  cardId: string;
  petId: string;
  seenAt: Date | null;
  newScans: number;
  newMessages: number;
  newLocations: number;
}

export interface StoredLink {
  createdAt: Date;
  /** Null without EMERGENCY_LINK_KEY at creation, or for links made before it was stored. */
  tokenCiphertext: Buffer | null;
}

/**
 * emergency_tokens (server-only link hash and sealed token), the scans and finder replies of
 * a card, and the pet facts a public card may show (CON-petcare-003 section 2.7).
 */
export function createEmergencyRepository(db: Db) {
  /** Scans, replies and notes belong to one link: they go when it is replaced or revoked (2.7.5). */
  async function deleteActivity(cardIds: string[]): Promise<void> {
    if (cardIds.length === 0) return;
    await db.delete(emergencyScans).where(inArray(emergencyScans.cardId, cardIds));
    await db.delete(emergencyReplies).where(inArray(emergencyReplies.cardId, cardIds));
    await db.delete(emergencyNotes).where(inArray(emergencyNotes.cardId, cardIds));
    await db.delete(emergencySeen).where(inArray(emergencySeen.cardId, cardIds));
  }

  return {
    deleteActivity,

    /**
     * Like replaceToken, but only for a card that still has a link (cli regenerate-links): a
     * revoked or tombstoned link is not recreated. Null when there is none.
     */
    async replaceExistingToken(
      cardId: string,
      tokenHash: Buffer,
      tokenCiphertext: Buffer | null,
    ): Promise<Date | null> {
      const createdAt = new Date();
      const rows = await db
        .update(emergencyTokens)
        .set({ tokenHash, tokenCiphertext, scanNotifiedAt: null, createdAt })
        .where(eq(emergencyTokens.cardId, cardId))
        .returning({ createdAt: emergencyTokens.createdAt });
      if (rows.length === 0) return null;
      await deleteActivity([cardId]);
      return rows[0]?.createdAt ?? createdAt;
    },

    /**
     * Stores a new token for the card, replacing the old one, and deletes the old link's
     * scans, replies and notes. Run it in a unit of work so both happen or neither.
     */
    async replaceToken(
      cardId: string,
      tokenHash: Buffer,
      tokenCiphertext: Buffer | null,
    ): Promise<Date> {
      const values = { tokenHash, tokenCiphertext, scanNotifiedAt: null, createdAt: new Date() };
      const [row] = await db
        .insert(emergencyTokens)
        .values({ cardId, ...values })
        .onConflictDoUpdate({ target: emergencyTokens.cardId, set: values })
        .returning({ createdAt: emergencyTokens.createdAt });
      await deleteActivity([cardId]);
      return row?.createdAt ?? values.createdAt;
    },

    /** Revokes the link with its scans, replies and notes. Returns false when there was none. */
    async deleteToken(cardId: string): Promise<boolean> {
      const gone = await db
        .delete(emergencyTokens)
        .where(eq(emergencyTokens.cardId, cardId))
        .returning({ cardId: emergencyTokens.cardId });
      await deleteActivity([cardId]);
      return gone.length > 0;
    },

    /** Every card that has a link, lost or not (cli regenerate-links). */
    async cardsWithLink(): Promise<string[]> {
      const rows = await db.select({ cardId: emergencyTokens.cardId }).from(emergencyTokens);
      return rows.map((r) => r.cardId);
    },

    /**
     * The public board (CON-003 2.7.6): the 50 newest of the card's notes and its non-hidden
     * finder replies with a message, sorted by (at, id), returned oldest first.
     */
    async board(
      cardId: string,
    ): Promise<{ kind: 'household' | 'finder'; at: Date; id: string; message: string }[]> {
      const notes = await db
        .select({ id: emergencyNotes.id, at: emergencyNotes.at, message: emergencyNotes.message })
        .from(emergencyNotes)
        .where(eq(emergencyNotes.cardId, cardId))
        .orderBy(desc(emergencyNotes.at), desc(emergencyNotes.id))
        .limit(BOARD_LIMIT);
      const replies = await db
        .select({
          id: emergencyReplies.id,
          at: emergencyReplies.at,
          message: sql<string>`${emergencyReplies.message}`,
        })
        .from(emergencyReplies)
        .where(
          and(
            eq(emergencyReplies.cardId, cardId),
            isNull(emergencyReplies.hiddenAt),
            isNotNull(emergencyReplies.message),
          ),
        )
        .orderBy(desc(emergencyReplies.at), desc(emergencyReplies.id))
        .limit(BOARD_LIMIT);
      const entries = [
        ...notes.map((n) => ({ kind: 'household' as const, ...n })),
        ...replies.map((r) => ({ kind: 'finder' as const, ...r })),
      ];
      entries.sort((a, b) => b.at.getTime() - a.at.getTime() || (a.id < b.id ? 1 : -1));
      return entries.slice(0, BOARD_LIMIT).reverse();
    },

    /**
     * Adds a note under a lock on the card's token row, so two posts cannot make 51. Returns
     * 'noLink' without a token row and 'full' at 50. Run it in a unit of work.
     */
    async insertNote(row: {
      id: string;
      cardId: string;
      authorUserId: string;
      message: string;
      at: Date;
    }): Promise<'ok' | 'noLink' | 'full'> {
      const locked = await db
        .select({ cardId: emergencyTokens.cardId })
        .from(emergencyTokens)
        .where(eq(emergencyTokens.cardId, row.cardId))
        .for('update');
      if (locked.length === 0) return 'noLink';
      const [total] = await db
        .select({ n: count() })
        .from(emergencyNotes)
        .where(eq(emergencyNotes.cardId, row.cardId));
      if (Number(total?.n ?? 0) >= BOARD_LIMIT) return 'full';
      await db.insert(emergencyNotes).values(row);
      return 'ok';
    },

    async deleteNote(cardId: string, noteId: string): Promise<boolean> {
      const gone = await db
        .delete(emergencyNotes)
        .where(and(eq(emergencyNotes.id, noteId), eq(emergencyNotes.cardId, cardId)))
        .returning({ id: emergencyNotes.id });
      return gone.length > 0;
    },

    /** Hide keeps the first `hidden_at`; show clears it. False when the reply is not on the card. */
    async setReplyHidden(cardId: string, replyId: string, hidden: boolean): Promise<boolean> {
      const rows = await db
        .update(emergencyReplies)
        .set({ hiddenAt: hidden ? sql`COALESCE(${emergencyReplies.hiddenAt}, now())` : null })
        .where(and(eq(emergencyReplies.id, replyId), eq(emergencyReplies.cardId, cardId)))
        .returning({ id: emergencyReplies.id });
      return rows.length > 0;
    },

    /**
     * Stores the member's seen time for the card (CON-003 2.7.7): the greatest of the stored time
     * and the lesser of `upTo` and `now`, where `now` is the service clock, not the database's.
     */
    async markSeen(cardId: string, userId: string, upTo: Date, now: Date): Promise<void> {
      const capped = new Date(Math.min(upTo.getTime(), now.getTime()));
      await db
        .insert(emergencySeen)
        .values({ cardId, userId, seenAt: capped })
        .onConflictDoUpdate({
          target: [emergencySeen.cardId, emergencySeen.userId],
          set: {
            seenAt: sql`GREATEST(${emergencySeen.seenAt}, ${capped.toISOString()}::timestamptz)`,
          },
        });
    },

    /** Deletes the user's seen rows for every card of the household (leave, removal, account deletion). */
    async deleteSeenOfMember(householdId: string, userId: string): Promise<void> {
      await db.execute(sql`
        DELETE FROM emergency_seen s
        USING emergency_cards c
        WHERE s.user_id = ${userId} AND s.card_id = c.id AND c.household_id = ${householdId}`);
    },

    /**
     * One statement over the household's live cards that have a link: the caller's seen time and
     * the counts of scans, finder messages (hidden included) and finder locations after it.
     */
    async summary(householdId: string, userId: string): Promise<SummaryRow[]> {
      const result = await db.execute<{
        card_id: string;
        pet_id: string;
        seen_at: Date | null;
        new_scans: number;
        new_messages: number;
        new_locations: number;
      }>(sql`
        SELECT c.id AS card_id, c.pet_id, s.seen_at,
          (SELECT count(*)::int FROM emergency_scans x
             WHERE x.card_id = c.id AND (s.seen_at IS NULL OR x.at > s.seen_at)) AS new_scans,
          (SELECT count(*)::int FROM emergency_replies x
             WHERE x.card_id = c.id AND x.message IS NOT NULL
               AND (s.seen_at IS NULL OR x.at > s.seen_at)) AS new_messages,
          (SELECT count(*)::int FROM emergency_replies x
             WHERE x.card_id = c.id AND x.lat IS NOT NULL
               AND (s.seen_at IS NULL OR x.at > s.seen_at)) AS new_locations
        FROM emergency_cards c
        JOIN emergency_tokens t ON t.card_id = c.id
        LEFT JOIN emergency_seen s ON s.card_id = c.id AND s.user_id = ${userId}
        WHERE c.household_id = ${householdId} AND c.deleted_at IS NULL
        ORDER BY c.id`);
      return result.rows.map((r) => ({
        cardId: r.card_id,
        petId: r.pet_id,
        seenAt: r.seen_at === null ? null : new Date(r.seen_at),
        newScans: r.new_scans,
        newMessages: r.new_messages,
        newLocations: r.new_locations,
      }));
    },

    async linkOf(cardId: string): Promise<StoredLink | null> {
      const [row] = await db
        .select({
          createdAt: emergencyTokens.createdAt,
          tokenCiphertext: emergencyTokens.tokenCiphertext,
        })
        .from(emergencyTokens)
        .where(eq(emergencyTokens.cardId, cardId));
      return row ?? null;
    },

    async cardOfToken(tokenHash: Buffer): Promise<string | null> {
      const [row] = await db
        .select({ cardId: emergencyTokens.cardId })
        .from(emergencyTokens)
        .where(eq(emergencyTokens.tokenHash, tokenHash));
      return row?.cardId ?? null;
    },

    async insertScan(row: { id: string; cardId: string; at: Date } & Pick<ScanRow, 'device'>) {
      await db.insert(emergencyScans).values(row);
    },

    /**
     * Claims the card's scan push: true at most once an hour (CON-003 2.7.4). It updates the
     * token row, so concurrent scans in other transactions wait on its lock and see the new time.
     */
    async claimScanNotice(cardId: string, now: Date): Promise<boolean> {
      const claimed = await db
        .update(emergencyTokens)
        .set({ scanNotifiedAt: now })
        .where(
          and(
            eq(emergencyTokens.cardId, cardId),
            or(
              isNull(emergencyTokens.scanNotifiedAt),
              lt(emergencyTokens.scanNotifiedAt, new Date(now.getTime() - HOUR_MS)),
            ),
          ),
        )
        .returning({ cardId: emergencyTokens.cardId });
      return claimed.length > 0;
    },

    /** lat and lng are rounded to 4 decimals by the column type, accuracy here. */
    async insertReply(row: ReplyRow & { cardId: string }) {
      await db.insert(emergencyReplies).values({
        ...row,
        accuracyM: row.accuracyM === null ? null : Math.round(row.accuracyM),
      });
    },

    /** Newest first, at most ACTIVITY_LIMIT of each, and the count of every scan. */
    async activity(cardId: string): Promise<{
      scanCount: number;
      scans: ScanRow[];
      replies: ActivityReplyRow[];
      notes: NoteRow[];
    }> {
      const [total] = await db
        .select({ n: count() })
        .from(emergencyScans)
        .where(eq(emergencyScans.cardId, cardId));
      const scans = await db
        .select({ at: emergencyScans.at, device: emergencyScans.device })
        .from(emergencyScans)
        .where(eq(emergencyScans.cardId, cardId))
        .orderBy(desc(emergencyScans.at), desc(emergencyScans.id))
        .limit(ACTIVITY_LIMIT);
      const replies = await db
        .select({
          id: emergencyReplies.id,
          at: emergencyReplies.at,
          message: emergencyReplies.message,
          contact: emergencyReplies.contact,
          lat: emergencyReplies.lat,
          lng: emergencyReplies.lng,
          accuracyM: emergencyReplies.accuracyM,
          hiddenAt: emergencyReplies.hiddenAt,
        })
        .from(emergencyReplies)
        .where(eq(emergencyReplies.cardId, cardId))
        .orderBy(desc(emergencyReplies.at), desc(emergencyReplies.id))
        .limit(ACTIVITY_LIMIT);
      const notes = await db
        .select({ id: emergencyNotes.id, at: emergencyNotes.at, message: emergencyNotes.message })
        .from(emergencyNotes)
        .where(eq(emergencyNotes.cardId, cardId))
        .orderBy(desc(emergencyNotes.at), desc(emergencyNotes.id))
        .limit(BOARD_LIMIT);
      return {
        scanCount: Number(total?.n ?? 0),
        scans: scans as ScanRow[],
        replies: replies.map(({ hiddenAt, ...r }) => ({ ...r, hidden: hiddenAt !== null })),
        notes,
      };
    },

    /** Names only: allergies, other open conditions, and medications with their end dates. */
    async healthNames(petId: string): Promise<PetHealthNames> {
      const found = await db
        .select({ kind: conditions.kind, name: conditions.name })
        .from(conditions)
        .where(
          and(
            eq(conditions.petId, petId),
            isNull(conditions.deletedAt),
            isNull(conditions.resolvedOn),
          ),
        );
      const meds = await db
        .select({ name: medications.name, schedule: medications.schedule })
        .from(medications)
        .where(and(eq(medications.petId, petId), isNull(medications.deletedAt)));
      return {
        allergies: found.filter((c) => c.kind === 'allergy').map((c) => c.name),
        conditions: found
          .filter((c) => c.kind === 'chronic' || c.kind === 'other')
          .map((c) => c.name),
        medications: meds.map((m) => {
          const endOn = (m.schedule as { endOn?: string | null } | null)?.endOn;
          return { name: m.name, endOn: endOn ?? null };
        }),
      };
    },
  };
}
