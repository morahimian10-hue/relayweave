import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  decryptSecret,
  encryptSecret,
  generateGatewayKey,
  hashToken,
  loadOrCreateMasterKey,
  maskSecret,
  verifyTokenHash,
} from '../src/crypto.js';

describe('crypto vault utilities', () => {
  it('encrypts and decrypts secrets using AES-256-GCM with fresh IVs', () => {
    const key = Buffer.alloc(32, 7);
    const plain = 'sk-test-super-secret-token-123456';
    const c1 = encryptSecret(plain, key);
    const c2 = encryptSecret(plain, key);
    assert.notEqual(c1, c2, 'each encryption should use a unique random IV');
    assert.equal(decryptSecret(c1, key), plain);
    assert.equal(decryptSecret(c2, key), plain);
    assert.ok(!c1.includes(plain));
  });

  it('rejects tampered ciphertext or wrong master key', () => {
    const key = Buffer.alloc(32, 11);
    const otherKey = Buffer.alloc(32, 99);
    const env = encryptSecret('secret-value', key);
    const parts = env.split(':');
    const cipherBuf = Buffer.from(parts[3], 'base64');
    cipherBuf[0] ^= 0xff;
    parts[3] = cipherBuf.toString('base64');

    assert.throws(() => decryptSecret(parts.join(':'), key));
    assert.throws(() => decryptSecret(env, otherKey));
  });

  it('loads and persists master key to data dir', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rw-crypto-'));
    try {
      const first = loadOrCreateMasterKey(dir, '');
      const second = loadOrCreateMasterKey(dir, '');
      assert.equal(first.key.length, 32);
      assert.deepEqual(first.key, second.key);
      assert.equal(readFileSync(join(dir, 'master.key'), 'utf8').trim().length, 64);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('accepts valid env master key and rejects invalid length', () => {
    const hex = 'ab'.repeat(32);
    const loaded = loadOrCreateMasterKey(tmpdir(), hex);
    assert.equal(loaded.source, 'env');
    assert.equal(loaded.key.toString('hex'), hex);
    assert.throws(() => loadOrCreateMasterKey(tmpdir(), 'too-short'));
  });

  it('hashes and verifies gateway keys safely and masks secrets', () => {
    const k = generateGatewayKey('rw');
    assert.ok(k.startsWith('rw-'));
    const h = hashToken(k);
    assert.equal(verifyTokenHash(k, h), true);
    assert.equal(verifyTokenHash(k + 'x', h), false);
    assert.equal(maskSecret('short'), '••••••••');
    assert.match(maskSecret('sk-1234567890abcdef'), /^sk-1…cdef$/);
  });
});
