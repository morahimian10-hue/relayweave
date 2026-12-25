import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { RelayStore } from '../src/storage.js';

describe('RelayStore (SQLite + encrypted vault)', () => {
  it('never stores plaintext upstream API keys inside SQLite rows', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rw-store-'));
    const store = new RelayStore(dir);
    try {
      const secret = 'sk-ultra-sensitive-key-987654321';
      const created = store.createProvider({
        name: 'Secure Route',
        adapter: 'openai-compatible',
        baseUrl: 'https://example.invalid/v1',
        apiKey: secret,
        models: ['gpt-4o-mini'],
      });
      assert.equal(created.hasApiKey, true);
      assert.equal(created.apiKey, undefined);
      assert.ok(!created.keyPreview.includes(secret));

      const rawRow = store.db
        .prepare('SELECT encrypted_api_key, key_preview FROM providers WHERE id = ?')
        .get(created.id);
      assert.ok(!rawRow.encrypted_api_key.includes(secret));
      assert.ok(rawRow.encrypted_api_key.startsWith('v1:'));

      const withSecret = store.getProvider(created.id, { includeSecret: true });
      assert.equal(withSecret.apiKey, secret);
    } finally {
      store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('manages gateway key lifecycle and revocation', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rw-keys-'));
    const store = new RelayStore(dir);
    try {
      const created = store.createGatewayKey('Laptop CLI');
      assert.ok(store.verifyGatewayKey(created.apiKey));
      assert.equal(store.verifyGatewayKey('rw-invalid'), null);
      assert.equal(store.revokeGatewayKey(created.id), true);
      assert.equal(store.verifyGatewayKey(created.apiKey), null);
    } finally {
      store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('tracks route EWMA latency, daily caps, and privacy-preserving logs', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rw-stats-'));
    const store = new RelayStore(dir);
    try {
      const p = store.createProvider({
        name: 'Tracked',
        adapter: 'mock',
        models: ['mock-fast'],
        dailyRequestLimit: 2,
      });
      store.incrementDailyUsage(p.id);
      store.incrementDailyUsage(p.id);
      assert.equal(store.getDailyUsage(p.id), 2);

      store.recordRouteOutcome({ providerId: p.id, model: 'mock-fast', ok: true, latencyMs: 100 });
      store.recordRouteOutcome({ providerId: p.id, model: 'mock-fast', ok: true, latencyMs: 200 });
      const stat = store.getRouteStats().get(`${p.id}::mock-fast`);
      assert.equal(stat.requests, 2);
      assert.equal(stat.ewmaLatencyMs, 125); // 100 * 0.75 + 200 * 0.25

      store.logRequest({
        protocol: 'openai',
        requestedModel: 'auto',
        strategy: 'auto:fallback',
        selectedProviderId: p.id,
        selectedProviderName: p.name,
        selectedModel: 'mock-fast',
        status: 200,
        latencyMs: 120,
        inputTokens: 12,
        outputTokens: 30,
      });
      const summary = store.getSummaryMetrics();
      assert.equal(summary.totalRequests, 1);
      assert.equal(summary.successRate, 100);
      assert.equal(summary.totalInputTokens, 12);
    } finally {
      store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('sanitizes forbidden/CRLF custom headers and ignores blank numeric settings', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rw-sec-'));
    const store = new RelayStore(dir);
    try {
      const p = store.createProvider({
        name: 'HeaderTest',
        adapter: 'openai-compatible',
        baseUrl: 'https://example.invalid/v1',
        models: ['m1'],
        headers: {
          Host: 'evil.example',
          Connection: 'keep-alive',
          'X-Custom': 'ok\r\nInjected: bad',
        },
      });
      assert.equal(p.headers.Host, undefined);
      assert.equal(p.headers.Connection, undefined);
      assert.equal(p.headers['X-Custom'], 'ok Injected: bad');

      const s = store.updateSettings({ fusionFanout: '', circuitCooldownMs: null });
      assert.equal(s.fusionFanout, 3);
      assert.equal(s.circuitCooldownMs, 30_000);
    } finally {
      store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
