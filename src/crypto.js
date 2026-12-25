import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const ENVELOPE_VERSION = 'v1';

/**
 * Loads an existing AES-256 master key or generates a new one on disk.
 * Environment variable RELAYWEAVE_MASTER_KEY accepts either 64 hex chars or 32-byte base64.
 */
export function loadOrCreateMasterKey(dataDir, envKey = process.env.RELAYWEAVE_MASTER_KEY) {
  if (envKey && envKey.trim() !== '') {
    const trimmed = envKey.trim();
    const buf = /^[0-9a-fA-F]{64}$/.test(trimmed)
      ? Buffer.from(trimmed, 'hex')
      : Buffer.from(trimmed, 'base64');
    if (buf.length !== KEY_BYTES) {
      throw new Error(
        'RELAYWEAVE_MASTER_KEY must decode to exactly 32 bytes (64 hex characters or 44 base64 characters).',
      );
    }
    return { key: buf, source: 'env' };
  }

  const keyPath = join(dataDir, 'master.key');
  if (existsSync(keyPath)) {
    const raw = readFileSync(keyPath, 'utf8').trim();
    const buf = Buffer.from(raw, 'hex');
    if (buf.length !== KEY_BYTES) {
      throw new Error(`Invalid master key length in ${keyPath}. Expected 64 hex characters.`);
    }
    return { key: buf, source: keyPath };
  }

  mkdirSync(dirname(keyPath), { recursive: true });
  const key = randomBytes(KEY_BYTES);
  writeFileSync(keyPath, key.toString('hex') + '\n', { encoding: 'utf8', mode: 0o600 });
  try {
    chmodSync(keyPath, 0o600);
  } catch {
    // Windows ACLs handle user profile permissions; POSIX chmod may be a no-op.
  }
  return { key, source: keyPath };
}

/**
 * Encrypts a UTF-8 secret with AES-256-GCM.
 * Returns a versioned colon-delimited envelope: v1:<iv_b64>:<tag_b64>:<cipher_b64>.
 */
export function encryptSecret(plaintext, masterKey) {
  if (typeof plaintext !== 'string' || plaintext.length === 0) {
    return '';
  }
  if (!Buffer.isBuffer(masterKey) || masterKey.length !== KEY_BYTES) {
    throw new Error('Master key must be a 32-byte Buffer.');
  }
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', masterKey, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${ENVELOPE_VERSION}:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

/**
 * Decrypts a versioned AES-256-GCM envelope. Throws if tampered or wrong key.
 */
export function decryptSecret(envelope, masterKey) {
  if (!envelope) {
    return '';
  }
  if (!Buffer.isBuffer(masterKey) || masterKey.length !== KEY_BYTES) {
    throw new Error('Master key must be a 32-byte Buffer.');
  }
  const parts = String(envelope).split(':');
  if (parts.length !== 4 || parts[0] !== ENVELOPE_VERSION) {
    throw new Error('Unsupported or malformed encrypted secret envelope.');
  }
  const iv = Buffer.from(parts[1], 'base64');
  const tag = Buffer.from(parts[2], 'base64');
  const ciphertext = Buffer.from(parts[3], 'base64');

  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) {
    throw new Error('Invalid IV or authentication tag length in secret envelope.');
  }

  const decipher = createDecipheriv('aes-256-gcm', masterKey, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString('utf8');
}

/**
 * Generates a high-entropy RelayWeave gateway API key (`rw-...`).
 */
export function generateGatewayKey(prefix = 'rw') {
  const token = randomBytes(24).toString('base64url');
  return `${prefix}-${token}`;
}

/**
 * Generates a short random URL-safe identifier.
 */
export function generateId(prefix = 'id') {
  return `${prefix}_${randomBytes(6).toString('hex')}`;
}

/**
 * Computes a SHA-256 hex digest suitable for storing API keys without plaintext.
 */
export function hashToken(token) {
  return createHash('sha256').update(String(token), 'utf8').digest('hex');
}

/**
 * Constant-time hex digest comparison.
 */
export function verifyTokenHash(candidate, expectedHashHex) {
  if (typeof candidate !== 'string' || typeof expectedHashHex !== 'string') {
    return false;
  }
  const actual = Buffer.from(hashToken(candidate), 'hex');
  let expected;
  try {
    expected = Buffer.from(expectedHashHex, 'hex');
  } catch {
    return false;
  }
  if (actual.length !== expected.length || actual.length === 0) {
    return false;
  }
  return timingSafeEqual(actual, expected);
}

/**
 * Masks a secret so only non-sensitive prefix/suffix hints are shown in UI or logs.
 */
export function maskSecret(secret) {
  if (!secret || typeof secret !== 'string') {
    return '';
  }
  if (secret.length <= 8) {
    return '••••••••';
  }
  const head = secret.slice(0, Math.min(4, Math.floor(secret.length / 4)));
  const tail = secret.slice(-4);
  return `${head}…${tail}`;
}
