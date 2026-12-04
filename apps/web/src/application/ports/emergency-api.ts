export type EmergencyErrorKind =
  'offline' | 'forbidden' | 'notFound' | 'rateLimited' | 'boardFull' | 'other';

export class EmergencyError extends Error {
  constructor(readonly kind: EmergencyErrorKind) {
    super(kind);
    this.name = 'EmergencyError';
  }
}

/** A newly created link. The address carries the secret token. */
export interface EmergencyLink {
  url: string;
  createdAt: string;
}

/** The active link; `url` is null when the server cannot show it again (no key, or an old link). */
export interface EmergencyLinkState {
  url: string | null;
  createdAt: string;
}

/** What a finder sees: `isLost` always, the rest only if the owner switched it on. */
export interface PublicEmergencyCard {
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
  /** The link's message board, oldest first. Missing from an older server: read it as empty. */
  board?: BoardEntry[];
}

/** One message on the public board: no author, contact, location or id. */
export interface BoardEntry {
  kind: 'household' | 'finder';
  at: string;
  message: string;
}

export type DeviceClass = 'android' | 'iphone' | 'ipad' | 'desktop' | 'other';

/** Scans and finder replies of the active link, newest first (CON-petcare-001). */
export interface EmergencyActivity {
  scanCount: number;
  scans: { at: string; device: DeviceClass }[];
  replies: {
    id: string;
    at: string;
    message: string | null;
    contact: string | null;
    location: { lat: number; lng: number; accuracyM?: number } | null;
    /** True when the message is off the public board. */
    hidden?: boolean;
  }[];
  /** Household notes on the public board, newest first. */
  notes?: { id: string; at: string; message: string }[];
}

/** What is new for the caller on each card with an active link (CON-petcare-001 v0.4.0). */
export interface EmergencySummary {
  cards: {
    cardId: string;
    petId: string;
    seenAt: string | null;
    newScans: number;
    newMessages: number;
    newLocations: number;
  }[];
}

/** What the open finder page refreshes: the board and the lost flag only. */
export interface PublicEmergencyBoard {
  isLost: boolean;
  board: BoardEntry[];
  lostSince?: string | null;
  lostMessage?: string | null;
}

/** What a finder sends: at least one of the three. */
export interface FinderReply {
  message?: string;
  contact?: string;
  location?: { lat: number; lng: number; accuracyM?: number };
}

/** The emergency-link endpoints. The card itself is an ordinary synced record. */
export interface EmergencyApi {
  createLink(cardId: string): Promise<EmergencyLink>;
  /** The card's active link, or null when it has none. */
  getLink(cardId: string): Promise<EmergencyLinkState | null>;
  revokeLink(cardId: string): Promise<void>;
  listActivity(cardId: string): Promise<EmergencyActivity>;
  /** Leaves a household note on the public board. `boardFull` on the 409. */
  createNote(cardId: string, message: string): Promise<{ id: string; at: string }>;
  deleteNote(cardId: string, noteId: string): Promise<void>;
  /** Takes a finder's message off the public board (idempotent). */
  hideReply(cardId: string, replyId: string): Promise<void>;
  showReply(cardId: string, replyId: string): Promise<void>;
  /** Throws EmergencyError: `notFound` when the link is gone, `rateLimited` after 5 an hour. */
  sendReply(token: string, reply: FinderReply): Promise<void>;
  /** What is new for the caller on each card of the household; `notFound` for a non-member. */
  summary(householdId: string): Promise<EmergencySummary>;
  /** Records that the caller has seen the link's activity up to `upTo` (204). */
  markSeen(cardId: string, upTo: string): Promise<void>;
  /** The public board and lost flag only: no scan is recorded. Null when the link is gone. */
  publicBoard(token: string): Promise<PublicEmergencyBoard | null>;
  /** The public card behind a token, or null when the link is unknown or revoked. */
  publicCard(token: string): Promise<PublicEmergencyCard | null>;
}
