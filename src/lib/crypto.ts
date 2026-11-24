import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { DATA_DIR, MASTER_KEY_FILE } from './config';

/**
 * Secret storage.
 *
 * The Clore API token is the only true secret the console holds. It is stored
 * encrypted (AES-256-GCM) so it never sits in plaintext on disk, and the
 * master key lives in a separate file that is excluded from git.
 *
 * The key is derived from a random 32-byte keyfile rather than from a
 * password, because the console is a local single-user tool: there is no
 * passphrase to lose.
 */

const ALGO = 'aes-256-gcm';
const IV_BYTES = 12;
const KEY_BYTES = 32;

let cachedKey: Buffer | null = null;

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

/**
 * Load (or create) the master key.
 *
 * `QRC_MASTER_KEY` (base64) wins when present so the state file can be
 * restored onto another machine without copying the keyfile.
 */
function loadKey(): Buffer {
  if (cachedKey) return cachedKey;

  const fromEnv = process.env.QRC_MASTER_KEY;
  if (fromEnv) {
    const buf = Buffer.from(fromEnv, 'base64');
    if (buf.length !== KEY_BYTES) {
      throw new Error(
        `QRC_MASTER_KEY must decode to ${KEY_BYTES} bytes, got ${buf.length}`,
      );
    }
    cachedKey = buf;
    return cachedKey;
  }

  ensureDataDir();

  if (fs.existsSync(MASTER_KEY_FILE)) {
    const raw = fs.readFileSync(MASTER_KEY_FILE, 'utf8').trim();
    const buf = Buffer.from(raw, 'base64');
    if (buf.length !== KEY_BYTES) {
      throw new Error(
        `Master key at ${MASTER_KEY_FILE} is corrupt (expected ${KEY_BYTES} bytes, got ${buf.length})`,
      );
    }
    cachedKey = buf;
    return cachedKey;
  }

  const key = crypto.randomBytes(KEY_BYTES);
  fs.writeFileSync(MASTER_KEY_FILE, key.toString('base64'), { mode: 0o600 });
  try {
    // Best-effort on POSIX. Windows ignores POSIX mode bits.
    fs.chmodSync(MASTER_KEY_FILE, 0o600);
  } catch {
    /* ignore */
  }
  cachedKey = key;
  return key;
}

/** Encrypt a plaintext string into `v1:<iv>:<tag>:<ciphertext>` (base64url). */
export function encryptSecret(plaintext: string): string {
  const key = loadKey();
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(ALGO, key, iv);
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return [
    'v1',
    iv.toString('base64url'),
    tag.toString('base64url'),
    ciphertext.toString('base64url'),
  ].join(':');
}

/** Reverse `encryptSecret`. Returns null when the payload is malformed. */
export function decryptSecret(payload: string | undefined | null): string | null {
  if (!payload) return null;
  const parts = payload.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') return null;
  try {
    const key = loadKey();
    const iv = Buffer.from(parts[1], 'base64url');
    const tag = Buffer.from(parts[2], 'base64url');
    const ciphertext = Buffer.from(parts[3], 'base64url');
    const decipher = crypto.createDecipheriv(ALGO, key, iv);
    decipher.setAuthTag(tag);
    const out = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return out.toString('utf8');
  } catch {
    return null;
  }
}

/** True when the string looks like an encrypted payload we produced. */
export function isEncrypted(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith('v1:') && value.split(':').length === 4;
}

/**
 * A stable, non-reversible fingerprint of a secret.
 *
 * Used so the UI can tell "a token is stored" without ever receiving it.
 */
export function secretFingerprint(secret: string): string {
  return crypto.createHash('sha256').update(secret).digest('hex').slice(0, 12);
}

/** Random hex token, used for CSRF tokens and worker ids. */
export function randomToken(bytes = 16): string {
  return crypto.randomBytes(bytes).toString('hex');
}

/**
 * Write a file atomically: write to a temp sibling, then rename over the
 * target. A crash mid-write can never leave a half-written state file.
 */
export function atomicWriteFile(target: string, contents: string): void {
  ensureDataDir();
  const tmp = path.join(path.dirname(target), `.${path.basename(target)}.${process.pid}.tmp`);
  fs.writeFileSync(tmp, contents, 'utf8');
  fs.renameSync(tmp, target);
}
