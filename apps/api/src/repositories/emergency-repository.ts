import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { Db } from '../db/connection';
import {
  conditions,
  emergencyReplies,
  emergencyScans,
  emergencyTokens,
  medications,
} from '../db/schema';

export interface PetHealthNames {
  allergies: string[];
  conditions: string[];
  medications: { name: string; endOn: string | null }[];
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
  /** Scans and replies belong to one link: they go when it is replaced or revoked (2.7.5). */
  async function deleteActivity(cardIds: string[]): Promise<void> {
    if (cardIds.length === 0) return;
    await db.delete(emergencyScans).where(inArray(emergencyScans.cardId, cardIds));
    await db.delete(emergencyReplies).where(inArray(emergencyReplies.cardId, cardIds));
  }

  return {
    deleteActivity,

    /**
     * Stores a new token for the card, replacing the old one, and deletes the old link's
     * scans and replies. Run it in a unit of work so both happen or neither.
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

    /** Revokes the link with its scans and replies. Returns false when there was none. */
    async deleteToken(cardId: string): Promise<boolean> {
      const gone = await db
        .delete(emergencyTokens)
        .where(eq(emergencyTokens.cardId, cardId))
        .returning({ cardId: emergencyTokens.cardId });
      await deleteActivity([cardId]);
      return gone.length > 0;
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
        conditions: found.filter((c) => c.kind !== 'allergy').map((c) => c.name),
        medications: meds.map((m) => {
          const endOn = (m.schedule as { endOn?: string | null } | null)?.endOn;
          return { name: m.name, endOn: endOn ?? null };
        }),
      };
    },
  };
}
