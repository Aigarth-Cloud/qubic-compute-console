import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'qrc-crypto-'));
process.env.QRC_DATA_DIR = DATA_DIR;

const { decryptSecret, encryptSecret, isEncrypted, secretFingerprint } = await import(
  '@/lib/crypto'
);

afterEach(() => {
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
});

describe('secret storage', () => {
  it('round-trips a value', () => {
    const encrypted = encryptSecret('clore-token-abc123');
    expect(encrypted).not.toContain('clore-token-abc123');
    expect(decryptSecret(encrypted)).toBe('clore-token-abc123');
  });

  it('never produces the same ciphertext twice', () => {
    const a = encryptSecret('same');
    const b = encryptSecret('same');
    expect(a).not.toBe(b);
    expect(decryptSecret(a)).toBe(decryptSecret(b));
  });

  it('returns null for a tampered payload', () => {
    const encrypted = encryptSecret('value');
    const parts = encrypted.split(':');
    parts[3] = Buffer.from('tampered').toString('base64url');
    expect(decryptSecret(parts.join(':'))).toBeNull();
  });

  it('returns null for values that were never encrypted', () => {
    expect(decryptSecret('plain-text')).toBeNull();
    expect(decryptSecret(undefined)).toBeNull();
    expect(decryptSecret('')).toBeNull();
  });

  it('recognises its own payload format', () => {
    expect(isEncrypted(encryptSecret('x'))).toBe(true);
    expect(isEncrypted('plain-text')).toBe(false);
    expect(isEncrypted(42)).toBe(false);
  });

  it('produces a stable, non-reversible fingerprint', () => {
    const fingerprint = secretFingerprint('token');
    expect(fingerprint).toHaveLength(12);
    expect(fingerprint).toBe(secretFingerprint('token'));
    expect(fingerprint).not.toBe(secretFingerprint('other'));
    expect(fingerprint).not.toContain('token');
  });
});
