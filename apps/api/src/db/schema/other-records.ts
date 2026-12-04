import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  char,
  check,
  date,
  index,
  integer,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { bytea, tz } from './columns';
import { recordColumns, versionCheck } from './record-columns';

export const documents = pgTable(
  'documents',
  {
    ...recordColumns(),
    petId: uuid('pet_id'),
    title: text('title').notNull(),
    category: text('category').notNull(),
    fileId: uuid('file_id').notNull(),
    linkedRecordType: text('linked_record_type'),
    linkedRecordId: uuid('linked_record_id'),
  },
  (t) => [
    index('documents_household_idx').on(t.householdId, t.petId),
    versionCheck('documents', t.version),
  ],
);

export const expenses = pgTable(
  'expenses',
  {
    ...recordColumns(),
    petId: uuid('pet_id'),
    spentOn: date('spent_on', { mode: 'string' }).notNull(),
    category: text('category').notNull(),
    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
    currency: char('currency', { length: 3 }).notNull(),
    note: text('note'),
    fileId: uuid('file_id'),
  },
  (t) => [
    index('expenses_household_idx').on(t.householdId, t.spentOn),
    versionCheck('expenses', t.version),
    check('expenses_amount_minor_check', sql`${t.amountMinor} >= 0`),
  ],
);

export const contacts = pgTable(
  'contacts',
  {
    ...recordColumns(),
    name: text('name').notNull(),
    role: text('role').notNull(),
    phone: text('phone'),
    email: text('email'),
    address: text('address'),
    website: text('website'),
    note: text('note'),
  },
  (t) => [index('contacts_household_idx').on(t.householdId), versionCheck('contacts', t.version)],
);

export const emergencyCards = pgTable(
  'emergency_cards',
  {
    ...recordColumns(),
    petId: uuid('pet_id').notNull(),
    visibleFields: text('visible_fields')
      .array()
      .notNull()
      .default(sql`'{}'`),
    ownerDisplayName: text('owner_display_name'),
    ownerPhone: text('owner_phone'),
    notes: text('notes'),
    isLost: boolean('is_lost').notNull().default(false),
    lostSince: timestamp('lost_since', tz),
    lostMessage: text('lost_message'),
  },
  (t) => [
    uniqueIndex('emergency_cards_pet_uq')
      .on(t.petId)
      .where(sql`${t.deletedAt} IS NULL`),
    versionCheck('emergency_cards', t.version),
  ],
);

/**
 * Public link token for an emergency card: server-only, never synced. `tokenCiphertext` is
 * nonce(12) || AES-256-GCM(32) || tag(16) under EMERGENCY_LINK_KEY, AAD = the card id
 * (CON-petcare-003 section 2.7.1); NULL without the key or for links made before it.
 */
export const emergencyTokens = pgTable(
  'emergency_tokens',
  {
    cardId: uuid('card_id')
      .primaryKey()
      .references(() => emergencyCards.id, { onDelete: 'cascade' }),
    tokenHash: bytea('token_hash').notNull().unique(),
    createdAt: timestamp('created_at', tz).notNull().defaultNow(),
    tokenCiphertext: bytea('token_ciphertext'),
    scanNotifiedAt: timestamp('scan_notified_at', tz),
  },
  (t) => [
    check('emergency_tokens_token_ciphertext_check', sql`octet_length(${t.tokenCiphertext}) = 60`),
  ],
);

/** Opens of the public card. No IP and no User-Agent string, only a coarse device class. */
export const emergencyScans = pgTable(
  'emergency_scans',
  {
    id: uuid('id').primaryKey(),
    cardId: uuid('card_id')
      .notNull()
      .references(() => emergencyCards.id, { onDelete: 'cascade' }),
    at: timestamp('at', tz).notNull().defaultNow(),
    device: text('device').notNull(),
  },
  (t) => [
    index('emergency_scans_card_idx').on(t.cardId, t.at.desc().nullsFirst()),
    check(
      'emergency_scans_device_check',
      sql`${t.device} IN ('android','iphone','ipad','desktop','other')`,
    ),
  ],
);

/** What a finder chose to send from the public page. */
export const emergencyReplies = pgTable(
  'emergency_replies',
  {
    id: uuid('id').primaryKey(),
    cardId: uuid('card_id')
      .notNull()
      .references(() => emergencyCards.id, { onDelete: 'cascade' }),
    at: timestamp('at', tz).notNull().defaultNow(),
    message: text('message'),
    contact: text('contact'),
    lat: numeric('lat', { precision: 7, scale: 4, mode: 'number' }),
    lng: numeric('lng', { precision: 8, scale: 4, mode: 'number' }),
    accuracyM: integer('accuracy_m'),
    /** Set by a household member to take the message off the public board (CON-003 2.7.6). */
    hiddenAt: timestamp('hidden_at', tz),
  },
  (t) => [
    index('emergency_replies_card_idx').on(t.cardId, t.at.desc().nullsFirst()),
    check('emergency_replies_message_check', sql`char_length(${t.message}) BETWEEN 1 AND 500`),
    check('emergency_replies_contact_check', sql`char_length(${t.contact}) BETWEEN 1 AND 100`),
    check('emergency_replies_lat_check', sql`${t.lat} BETWEEN -90 AND 90`),
    check('emergency_replies_lng_check', sql`${t.lng} BETWEEN -180 AND 180`),
    check('emergency_replies_accuracy_m_check', sql`${t.accuracyM} BETWEEN 0 AND 100000`),
    check('emergency_replies_location_pair_check', sql`(${t.lat} IS NULL) = (${t.lng} IS NULL)`),
    check(
      'emergency_replies_accuracy_needs_location_check',
      sql`${t.accuracyM} IS NULL OR ${t.lat} IS NOT NULL`,
    ),
    check(
      'emergency_replies_something_check',
      sql`${t.message} IS NOT NULL OR ${t.contact} IS NOT NULL OR ${t.lat} IS NOT NULL`,
    ),
  ],
);

/** Household messages for finders on the public board; the author is never public. */
export const emergencyNotes = pgTable(
  'emergency_notes',
  {
    id: uuid('id').primaryKey(),
    cardId: uuid('card_id')
      .notNull()
      .references(() => emergencyCards.id, { onDelete: 'cascade' }),
    authorUserId: text('author_user_id').notNull(),
    message: text('message').notNull(),
    at: timestamp('at', tz).notNull().defaultNow(),
  },
  (t) => [
    index('emergency_notes_card_idx').on(t.cardId, t.at.desc().nullsFirst()),
    check('emergency_notes_message_check', sql`char_length(${t.message}) BETWEEN 1 AND 500`),
  ],
);

/** What each member has seen of a card's link activity; server-only, never synced. */
export const emergencySeen = pgTable(
  'emergency_seen',
  {
    cardId: uuid('card_id')
      .notNull()
      .references(() => emergencyCards.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull(),
    seenAt: timestamp('seen_at', tz).notNull(),
  },
  (t) => [primaryKey({ columns: [t.cardId, t.userId] })],
);
