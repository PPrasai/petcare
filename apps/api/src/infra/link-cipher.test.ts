import { randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { SEALED_BYTES, createLinkCipher, newLinkKey } from './link-cipher';

// CON-petcare-003 I-21 (unit half): AES-256-GCM with the card id as AAD.
const key = () => Buffer.from(newLinkKey(), 'base64url');
const token = () => randomBytes(32).toString('base64url');

describe('link cipher (I-21)', () => {
  it('opens what it sealed, for the same card', () => {
    const cipher = createLinkCipher(key());
    const cardId = randomUUID();
    const t = token();
    const sealed = cipher.seal(cardId, t);
    expect(sealed).toHaveLength(SEALED_BYTES);
    expect(sealed).toHaveLength(60);
    expect(cipher.open(cardId, sealed)).toBe(t);
  });

  it('uses a fresh nonce each time', () => {
    const cipher = createLinkCipher(key());
    const cardId = randomUUID();
    const t = token();
    expect(cipher.seal(cardId, t).equals(cipher.seal(cardId, t))).toBe(false);
  });

  it('does not open a ciphertext moved to another card', () => {
    const cipher = createLinkCipher(key());
    const sealed = cipher.seal(randomUUID(), token());
    expect(cipher.open(randomUUID(), sealed)).toBeNull();
  });

  it('does not open under a different key', () => {
    const cardId = randomUUID();
    const sealed = createLinkCipher(key()).seal(cardId, token());
    expect(createLinkCipher(key()).open(cardId, sealed)).toBeNull();
  });

  it('does not open tampered or short bytes', () => {
    const cipher = createLinkCipher(key());
    const cardId = randomUUID();
    const sealed = cipher.seal(cardId, token());
    const flipped = Buffer.from(sealed);
    flipped[20] = (flipped[20] ?? 0) ^ 1;
    expect(cipher.open(cardId, flipped)).toBeNull();
    expect(cipher.open(cardId, sealed.subarray(0, 59))).toBeNull();
  });

  it('refuses a key that is not 32 bytes', () => {
    expect(() => createLinkCipher(randomBytes(16))).toThrow();
  });

  it('prints keys of 43 base64url characters', () => {
    const k = newLinkKey();
    expect(k).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(k, 'base64url')).toHaveLength(32);
  });
});
