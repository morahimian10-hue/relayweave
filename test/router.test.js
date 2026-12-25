import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { RelayError } from '../src/ir.js';
import { CircuitBreaker, RelayRouter } from '../src/router.js';
import { RelayStore } from '../src/storage.js';

describe('CircuitBreaker state machine', () => {
  it('transitions CLOSED -> OPEN -> HALF_OPEN -> CLOSED', () => {
    let now = 1_000_000;
    const cb = new CircuitBreaker({ failureThreshold: 2, cooldownMs: 10_000, clock: () => now });
    assert.equal(cb.canAttempt('p::m'), true);
    cb.recordFailure('p::m', new Error('fail 1'));
    assert.equal(cb.canAttempt('p::m'), true);
    cb.recordFailure('p::m', new Error('fail 2'));
    assert.equal(cb.canAttempt('p::m'), false);

    now += 10_001;
    assert.equal(cb.canAttempt('p::m'), true);
    assert.equal(cb.snapshot()['p::m'].status, 'half_open');

    cb.recordSuccess('p::m');
    assert.equal(cb.snapshot()['p::m'].status, 'closed');
    assert.equal(cb.snapshot()['p::m'].consecutiveFailures, 0);
  });

  it('opens immediately when Retry-After is supplied', () => {
    let now = 500_000;
    const cb = new CircuitBreaker({ failureThreshold: 5, cooldownMs: 10_000, clock: () => now });
    cb.recordFailure('p::m', new Error('429'), { retryAfterMs: 4_000 });
    assert.equal(cb.canAttempt('p::m'), false);
    now += 4_001;
    assert.equal(cb.canAttempt('p::m'), true);
  });
});

describe('RelayRouter strategies, failover, and fusion', () => {
  function withStore(fn) {
    const dir = mkdtempSync(join(tmpdir(), 'rw-router-'));
    const store = new RelayStore(dir);
    return Promise.resolve()
      .then(() => fn(store))
      .finally(() => {
        store.close();
        rmSync(dir, { recursive: true, force: true });
      });
  }

  it('fails over cleanly on 429 and skips daily-capped providers', () =>
    withStore(async (store) => {
      store.createProvider({ id: 'p-capped', name: 'Capped', adapter: 'mock', models: ['m1'], priority: 1, dailyRequestLimit: 1 });
      store.incrementDailyUsage('p-capped');
      store.createProvider({ id: 'p-429', name: 'Limited', adapter: 'mock', models: ['m1'], priority: 5, mockBehavior: 'rate-limit' });
      store.createProvider({ id: 'p-ok', name: 'Healthy', adapter: 'mock', models: ['m1'], priority: 10, mockBehavior: 'ok-fast' });

      const router = new RelayRouter(store);
      const res = await router.route({
        model: 'auto:fallback',
        messages: [{ role: 'user', content: 'ping' }],
        stream: false,
      });
      assert.equal(res.provider, 'Healthy');
      assert.equal(res.meta.failover, true);
      assert.equal(res.meta.attempts, 2);
      assert.equal(router.breaker.canAttempt('p-429::m1'), false);
    }));

  it('routes by latency, cost, quality, and round-robin', () =>
    withStore(async (store) => {
      const a = store.createProvider({ id: 'pa', name: 'A', adapter: 'mock', models: ['m'], priority: 10, costPer1M: 1.5, qualityScore: 98 });
      const b = store.createProvider({ id: 'pb', name: 'B', adapter: 'mock', models: ['m'], priority: 20, costPer1M: 0.1, qualityScore: 60 });
      store.recordRouteOutcome({ providerId: a.id, model: 'm', ok: true, latencyMs: 300 });
      store.recordRouteOutcome({ providerId: b.id, model: 'm', ok: true, latencyMs: 40 });

      const router = new RelayRouter(store);
      assert.equal(router.selectCandidates(router.resolveDirective('auto:latency', 'auto:fallback'))[0].provider.id, 'pb');
      assert.equal(router.selectCandidates(router.resolveDirective('auto:cost', 'auto:fallback'))[0].provider.id, 'pb');
      assert.equal(router.selectCandidates(router.resolveDirective('auto:quality', 'auto:fallback'))[0].provider.id, 'pa');

      const r1 = router.selectCandidates(router.resolveDirective('auto:round-robin', 'auto:fallback'))[0].provider.id;
      const r2 = router.selectCandidates(router.resolveDirective('auto:round-robin', 'auto:fallback'))[0].provider.id;
      assert.notEqual(r1, r2);
    }));

  it('dispatches Fusion concurrently and synthesizes via judge', () =>
    withStore(async (store) => {
      store.createProvider({ id: 'f1', name: 'One', adapter: 'mock', models: ['m1'], qualityScore: 70 });
      store.createProvider({ id: 'f2', name: 'Two', adapter: 'mock', models: ['m2'], qualityScore: 95 });

      const calls = [];
      const router = new RelayRouter(store, {
        invokeFn: async (provider, model, req) => {
          calls.push({ id: provider.id, isJudge: req.messages[0]?.role === 'system' });
          return {
            id: 'x',
            model,
            provider: provider.name,
            content: req.messages[0]?.role === 'system' ? 'FUSED FINAL' : `ans-${provider.id}`,
            finishReason: 'stop',
            usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
          };
        },
      });
      const res = await router.route({
        model: 'fusion',
        messages: [{ role: 'user', content: 'compare ideas' }],
        stream: false,
      });
      assert.equal(res.content, 'FUSED FINAL');
      assert.equal(res.meta.synthesized, true);
      assert.equal(res.meta.panelSuccesses, 2);
      assert.equal(calls.filter((c) => c.isJudge).length, 1);
    }));

  it('does not retry non-retryable 400 errors', () =>
    withStore(async (store) => {
      store.createProvider({ id: 'e1', name: 'BadReq', adapter: 'mock', models: ['m'], priority: 1 });
      store.createProvider({ id: 'e2', name: 'Backup', adapter: 'mock', models: ['m'], priority: 2 });
      let count = 0;
      const router = new RelayRouter(store, {
        invokeFn: async () => {
          count += 1;
          throw new RelayError('invalid params', { status: 400, code: 'bad_request', retryable: false });
        },
      });
      await assert.rejects(
        () => router.route({ model: 'auto', messages: [{ role: 'user', content: 'hi' }], stream: false }),
        { status: 400 },
      );
      assert.equal(count, 1);
    }));

  it('normalizes invalid fusion sub-strategies cleanly to auto:quality', () =>
    withStore((store) => {
      const router = new RelayRouter(store);
      assert.equal(router.resolveDirective('fusion:cost', 'auto:fallback').strategy, 'auto:cost');
      assert.equal(router.resolveDirective('fusion:nonexistent', 'auto:fallback').strategy, 'auto:quality');
    }));
});
