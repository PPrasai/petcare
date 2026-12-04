import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { LinkCipher } from '../services/ports';

const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const TOKEN_BYTES = 32;
/** nonce(12) || ciphertext(32) || tag(16), as `emergency_tokens.token_ciphertext` holds it. */
export const SEALED_BYTES = NONCE_BYTES + TOKEN_BYTES + TAG_BYTES;

/** The card id's 16 bytes: a ciphertext copied to another card's row fails to open. */
const aadOf = (cardId: string): Buffer => Buffer.from(cardId.replaceAll('-', ''), 'hex');

/** A new key for `cli link-key`: 32 random bytes as 43 base64url characters. */
export const newLinkKey = (): string => randomBytes(32).toString('base64url');

/**
 * AES-256-GCM over node:crypto (CON-petcare-003 section 2.7.1, ADR-23). The key is
 * EMERGENCY_LINK_KEY, decoded to exactly 32 bytes by config/env.ts.
 */
export function createLinkCipher(key: Buffer): LinkCipher {
  if (key.length !== 32) throw new Error('EMERGENCY_LINK_KEY must be 32 bytes');
  return {
    seal(cardId, token) {
      const raw = Buffer.from(token, 'base64url');
      if (raw.length !== TOKEN_BYTES) throw new Error('a link token is 32 bytes');
      const nonce = randomBytes(NONCE_BYTES);
      const cipher = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG_BYTES });
      cipher.setAAD(aadOf(cardId));
      const body = Buffer.concat([cipher.update(raw), cipher.final()]);
      return Buffer.concat([nonce, body, cipher.getAuthTag()]);
    },
    open(cardId, sealed) {
      if (sealed.length !== SEALED_BYTES) return null;
      try {
        const nonce = sealed.subarray(0, NONCE_BYTES);
        const body = sealed.subarray(NONCE_BYTES, NONCE_BYTES + TOKEN_BYTES);
        const tag = sealed.subarray(NONCE_BYTES + TOKEN_BYTES);
        const decipher = createDecipheriv('aes-256-gcm', key, nonce, {
          authTagLength: TAG_BYTES,
        });
        decipher.setAAD(aadOf(cardId));
        decipher.setAuthTag(tag);
        const raw = Buffer.concat([decipher.update(body), decipher.final()]);
        return raw.toString('base64url');
      } catch {
        return null;
      }
    },
  };
}
