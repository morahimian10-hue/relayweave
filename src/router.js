import { invokeProvider, openProviderStream } from './adapters/index.js';
import { generateId } from './crypto.js';
import { RelayError } from './ir.js';
import { ROUTING_STRATEGIES } from './presets.js';

/**
 * Per-route circuit breaker with CLOSED -> OPEN -> HALF_OPEN state machine.
 */
export class CircuitBreaker {
  constructor({ failureThreshold = 3, cooldownMs = 30_000, clock = () => Date.now() } = {}) {
    this.failureThreshold = failureThreshold;
    this.cooldownMs = cooldownMs;
    this.clock = clock;
    this.state = new Map();
  }

  configure({ failureThreshold, cooldownMs }) {
    if (Number.isFinite(failureThreshold) && failureThreshold >= 1) {
      this.failureThreshold = failureThreshold;
    }
    if (Number.isFinite(cooldownMs) && cooldownMs >= 1000) {
      this.cooldownMs = cooldownMs;
    }
  }

  #entry(key) {
    let e = this.state.get(key);
    if (!e) {
      e = { status: 'closed', consecutiveFailures: 0, openUntil: 0, lastError: null };
      this.state.set(key, e);
    }
    return e;
  }

  canAttempt(key) {
    const e = this.#entry(key);
    if (e.status === 'closed') return true;
    if (e.status === 'open') {
      if (this.clock() >= e.openUntil) {
        e.status = 'half_open';
        return true;
      }
      return false;
    }
    // half_open allows a probe attempt
    return true;
  }

  recordSuccess(key) {
    const e = this.#entry(key);
    e.status = 'closed';
    e.consecutiveFailures = 0;
    e.openUntil = 0;
    e.lastError = null;
  }

  recordFailure(key, err, { retryAfterMs = 0 } = {}) {
    const e = this.#entry(key);
    e.consecutiveFailures += 1;
    e.lastError = err?.message ? String(err.message).slice(0, 180) : 'upstream error';

    if (retryAfterMs > 0) {
      e.status = 'open';
      e.openUntil = this.clock() + retryAfterMs;
      return;
    }
    if (e.status === 'half_open' || e.consecutiveFailures >= this.failureThreshold) {
      e.status = 'open';
      e.openUntil = this.clock() + this.cooldownMs;
    }
  }

  reset(key = null) {
    if (key) {
      this.state.delete(key);
    } else {
      this.state.clear();
    }
  }

  snapshot() {
    const now = this.clock();
    const out = {};
    for (const [key, e] of this.state.entries()) {
      const effectiveStatus = e.status === 'open' && now >= e.openUntil ? 'half_open' : e.status;
      out[key] = {
        status: effectiveStatus,
        consecutiveFailures: e.consecutiveFailures,
        openUntil: effectiveStatus === 'open' ? new Date(e.openUntil).toISOString() : null,
        remainingMs: effectiveStatus === 'open' ? Math.max(0, e.openUntil - now) : 0,
        lastError: e.lastError,
      };
    }
    return out;
  }
}

/**
 * Adaptive multi-provider router supporting fallback, latency, round-robin,
 * cost, quality, explicit provider/model pinning, and concurrent response fusion.
 */
export class RelayRouter {
  constructor(store, { clock = () => Date.now(), invokeFn = invokeProvider, streamFn = openProviderStream } = {}) {
    this.store = store;
    this.clock = clock;
    this.invokeFn = invokeFn;
    this.streamFn = streamFn;
    this.roundRobinCursor = 0;

    const settings = store.getSettings();
    this.breaker = new CircuitBreaker({
      failureThreshold: settings.circuitFailureThreshold,
      cooldownMs: settings.circuitCooldownMs,
      clock,
    });
  }

  #syncBreakerSettings() {
    const settings = this.store.getSettings();
    this.breaker.configure({
      failureThreshold: settings.circuitFailureThreshold,
      cooldownMs: settings.circuitCooldownMs,
    });
    return settings;
  }

  /**
   * Resolves the requested model string into `{ strategy, mode, targetProvider, targetModel }`.
   */
  resolveDirective(requestedModel, defaultStrategy) {
    const raw = (requestedModel || 'auto').trim();
    if (raw === 'fusion' || raw.startsWith('fusion:')) {
      const requestedSub = raw.includes(':') ? `auto:${raw.slice(raw.indexOf(':') + 1)}` : 'auto:quality';
      return {
        mode: 'fusion',
        strategy: ROUTING_STRATEGIES.includes(requestedSub) ? requestedSub : 'auto:quality',
        targetProvider: null,
        targetModel: null,
      };
    }
    if (raw === 'auto') {
      return {
        mode: 'single',
        strategy: defaultStrategy || 'auto:fallback',
        targetProvider: null,
        targetModel: null,
      };
    }
    if (ROUTING_STRATEGIES.includes(raw)) {
      return {
        mode: 'single',
        strategy: raw,
        targetProvider: null,
        targetModel: null,
      };
    }
    if (raw.includes('/')) {
      const slashIdx = raw.indexOf('/');
      const left = raw.slice(0, slashIdx);
      const right = raw.slice(slashIdx + 1);
      // Match either explicit provider id/name or fall back to matching full model name (e.g. OpenRouter ids)
      const providers = this.store.listProviders({ enabledOnly: true });
      const byProvider = providers.find(
        (p) => p.id.toLowerCase() === left.toLowerCase() || p.name.toLowerCase() === left.toLowerCase(),
      );
      if (byProvider) {
        return {
          mode: 'single',
          strategy: 'pinned',
          targetProvider: byProvider.id,
          targetModel: right,
        };
      }
    }
    return {
      mode: 'single',
      strategy: defaultStrategy || 'auto:fallback',
      targetProvider: null,
      targetModel: raw,
    };
  }

  /**
   * Builds and orders eligible (provider, model) candidates according to the strategy.
   */
  selectCandidates(directive, { includeOpenCircuit = false } = {}) {
    const providers = this.store.listProviders({ includeSecret: true, enabledOnly: true });
    const stats = this.store.getRouteStats();
    const dailyUsage = this.store.getAllDailyUsage();
    const candidates = [];

    for (const provider of providers) {
      if (directive.targetProvider && provider.id !== directive.targetProvider) {
        continue;
      }
      if (provider.dailyRequestLimit > 0) {
        const used = dailyUsage.get(provider.id) || 0;
        if (used >= provider.dailyRequestLimit) continue;
      }

      const models = directive.targetProvider
        ? [directive.targetModel]
        : directive.targetModel
          ? provider.models.filter((m) => m === directive.targetModel)
          : provider.models;

      for (const model of models) {
        const key = `${provider.id}::${model}`;
        if (!includeOpenCircuit && !this.breaker.canAttempt(key)) {
          continue;
        }
        const stat = stats.get(key);
        candidates.push({
          key,
          provider,
          model,
          ewmaLatencyMs: stat?.ewmaLatencyMs || 0,
          successes: stat?.successes || 0,
          failures: stat?.failures || 0,
        });
      }
    }

    if (candidates.length === 0) return [];

    const strategy = directive.strategy;
    if (strategy === 'auto:latency') {
      candidates.sort((a, b) => {
        const aLat = a.ewmaLatencyMs > 0 ? a.ewmaLatencyMs : Number.POSITIVE_INFINITY;
        const bLat = b.ewmaLatencyMs > 0 ? b.ewmaLatencyMs : Number.POSITIVE_INFINITY;
        if (aLat !== bLat) return aLat - bLat;
        return a.provider.priority - b.provider.priority;
      });
    } else if (strategy === 'auto:cost') {
      candidates.sort((a, b) => {
        if (a.provider.costPer1M !== b.provider.costPer1M) {
          return a.provider.costPer1M - b.provider.costPer1M;
        }
        return a.provider.priority - b.provider.priority;
      });
    } else if (strategy === 'auto:quality') {
      candidates.sort((a, b) => {
        if (a.provider.qualityScore !== b.provider.qualityScore) {
          return b.provider.qualityScore - a.provider.qualityScore;
        }
        return a.provider.priority - b.provider.priority;
      });
    } else if (strategy === 'auto:round-robin') {
      const expanded = [];
      for (const c of candidates) {
        const repeats = Math.min(5, Math.max(1, c.provider.weight || 1));
        for (let i = 0; i < repeats; i++) expanded.push(c);
      }
      const start = this.roundRobinCursor % expanded.length;
      this.roundRobinCursor = (this.roundRobinCursor + 1) % 1_000_000;
      const rotated = [];
      const seen = new Set();
      for (let i = 0; i < expanded.length; i++) {
        const item = expanded[(start + i) % expanded.length];
        if (!seen.has(item.key)) {
          seen.add(item.key);
          rotated.push(item);
        }
      }
      return rotated;
    } else {
      // auto:fallback & pinned
      candidates.sort((a, b) => a.provider.priority - b.provider.priority);
    }

    return candidates;
  }

  /**
   * Lists virtual + concrete models advertised on `/v1/models` and `/api/tags`.
   */
  listPublicModels() {
    const models = [
      ...ROUTING_STRATEGIES.map((id) => ({ id, object: 'model', owned_by: 'relayweave-router' })),
      { id: 'auto', object: 'model', owned_by: 'relayweave-router' },
      { id: 'fusion', object: 'model', owned_by: 'relayweave-fusion' },
    ];
    for (const provider of this.store.listProviders({ enabledOnly: true })) {
      for (const m of provider.models) {
        models.push({
          id: `${provider.id}/${m}`,
          object: 'model',
          owned_by: provider.name,
        });
      }
    }
    return models;
  }

  /**
   * Executes a non-streaming completion with failover, circuit breaking, and optional Fusion.
   */
  async route(request) {
    const settings = this.#syncBreakerSettings();
    const requestId = generateId('req');
    const startedAt = this.clock();
    const directive = this.resolveDirective(request.model, settings.defaultStrategy);

    if (directive.mode === 'fusion') {
      return this.#routeFusion(request, directive, settings, requestId, startedAt);
    }

    let candidates = this.selectCandidates(directive);
    if (candidates.length === 0) {
      // Provide informative diagnostics when all routes are circuit-open vs unconfigured.
      const anyCandidates = this.selectCandidates(directive, { includeOpenCircuit: true });
      const msg =
        anyCandidates.length > 0
          ? 'All eligible routes are currently cooling down (circuit breaker open).'
          : 'No enabled provider route matches the requested model.';
      const status = anyCandidates.length > 0 ? 503 : 400;
      this.store.logRequest({
        id: requestId,
        protocol: request.rawMeta?.protocol || 'openai',
        requestedModel: request.model,
        strategy: directive.strategy,
        status,
        latencyMs: this.clock() - startedAt,
        errorCode: anyCandidates.length > 0 ? 'circuits_open' : 'no_route',
        errorMessage: msg,
      });
      throw new RelayError(msg, { status, code: anyCandidates.length > 0 ? 'circuits_open' : 'no_route' });
    }

    const attempts = [];
    let lastError = null;

    for (const candidate of candidates) {
      const attemptStart = this.clock();
      this.store.incrementDailyUsage(candidate.provider.id);
      try {
        const result = await this.invokeFn(candidate.provider, candidate.model, request);
        const attemptMs = this.clock() - attemptStart;
        this.breaker.recordSuccess(candidate.key);
        this.store.recordRouteOutcome({
          providerId: candidate.provider.id,
          model: candidate.model,
          ok: true,
          latencyMs: attemptMs,
          inputTokens: result.usage?.inputTokens || 0,
          outputTokens: result.usage?.outputTokens || 0,
          status: 200,
        });
        attempts.push({
          providerId: candidate.provider.id,
          providerName: candidate.provider.name,
          model: candidate.model,
          ok: true,
          status: 200,
          latencyMs: attemptMs,
        });

        const totalMs = this.clock() - startedAt;
        this.store.logRequest({
          id: requestId,
          protocol: request.rawMeta?.protocol || 'openai',
          requestedModel: request.model,
          strategy: directive.strategy,
          selectedProviderId: candidate.provider.id,
          selectedProviderName: candidate.provider.name,
          selectedModel: candidate.model,
          attempts,
          status: 200,
          latencyMs: totalMs,
          inputTokens: result.usage?.inputTokens || 0,
          outputTokens: result.usage?.outputTokens || 0,
        });

        return {
          ...result,
          id: requestId,
          meta: {
            strategy: directive.strategy,
            attempts: attempts.length,
            failover: attempts.length > 1,
            latencyMs: totalMs,
            route: `${candidate.provider.id}/${candidate.model}`,
          },
        };
      } catch (err) {
        const attemptMs = this.clock() - attemptStart;
        const status = err?.status || 502;
        const retryable = err instanceof RelayError ? err.retryable : true;
        this.breaker.recordFailure(candidate.key, err, { retryAfterMs: err?.retryAfterMs || 0 });
        this.store.recordRouteOutcome({
          providerId: candidate.provider.id,
          model: candidate.model,
          ok: false,
          latencyMs: attemptMs,
          status,
          error: err?.message,
        });
        attempts.push({
          providerId: candidate.provider.id,
          providerName: candidate.provider.name,
          model: candidate.model,
          ok: false,
          status,
          latencyMs: attemptMs,
          error: String(err?.message || err).slice(0, 180),
        });
        lastError = err;
        if (!retryable) break;
      }
    }

    const totalMs = this.clock() - startedAt;
    const status = lastError?.status || 502;
    const errorMessage = lastError?.message || 'All candidate routes failed.';
    this.store.logRequest({
      id: requestId,
      protocol: request.rawMeta?.protocol || 'openai',
      requestedModel: request.model,
      strategy: directive.strategy,
      attempts,
      status,
      latencyMs: totalMs,
      errorCode: lastError?.code || 'all_routes_failed',
      errorMessage,
    });
    throw new RelayError(errorMessage, {
      status,
      code: lastError?.code || 'all_routes_failed',
      retryable: false,
    });
  }

  /**
   * Concurrent Fusion mode: queries top-N eligible routes in parallel and uses
   * a judge route to synthesize a cohesive final answer.
   */
  async #routeFusion(request, directive, settings, requestId, startedAt) {
    if (!settings.fusionEnabled) {
      throw new RelayError('Fusion mode is disabled in settings.', {
        status: 403,
        code: 'fusion_disabled',
      });
    }

    const candidates = this.selectCandidates(directive).slice(0, settings.fusionFanout);
    if (candidates.length === 0) {
      throw new RelayError('No healthy routes available for fusion mode.', {
        status: 503,
        code: 'no_fusion_routes',
      });
    }

    const settled = await Promise.allSettled(
      candidates.map(async (c) => {
        const t0 = this.clock();
        this.store.incrementDailyUsage(c.provider.id);
        try {
          const res = await this.invokeFn(c.provider, c.model, request);
          const ms = this.clock() - t0;
          this.breaker.recordSuccess(c.key);
          this.store.recordRouteOutcome({
            providerId: c.provider.id,
            model: c.model,
            ok: true,
            latencyMs: ms,
            inputTokens: res.usage?.inputTokens || 0,
            outputTokens: res.usage?.outputTokens || 0,
            status: 200,
          });
          return { candidate: c, res, latencyMs: ms };
        } catch (err) {
          const ms = this.clock() - t0;
          this.breaker.recordFailure(c.key, err, { retryAfterMs: err?.retryAfterMs || 0 });
          this.store.recordRouteOutcome({
            providerId: c.provider.id,
            model: c.model,
            ok: false,
            latencyMs: ms,
            status: err?.status || 502,
            error: err?.message,
          });
          throw Object.assign(err, { candidate: c, latencyMs: ms });
        }
      }),
    );

    const successes = [];
    const attempts = [];
    let totalIn = 0;
    let totalOut = 0;

    for (const outcome of settled) {
      if (outcome.status === 'fulfilled') {
        const { candidate, res, latencyMs } = outcome.value;
        successes.push({ candidate, res, latencyMs });
        totalIn += res.usage?.inputTokens || 0;
        totalOut += res.usage?.outputTokens || 0;
        attempts.push({
          providerId: candidate.provider.id,
          providerName: candidate.provider.name,
          model: candidate.model,
          ok: true,
          status: 200,
          latencyMs,
        });
      } else {
        const err = outcome.reason;
        attempts.push({
          providerId: err?.candidate?.provider?.id,
          providerName: err?.candidate?.provider?.name,
          model: err?.candidate?.model,
          ok: false,
          status: err?.status || 502,
          latencyMs: err?.latencyMs || 0,
          error: String(err?.message || err).slice(0, 180),
        });
      }
    }

    if (successes.length === 0) {
      const totalMs = this.clock() - startedAt;
      this.store.logRequest({
        id: requestId,
        protocol: request.rawMeta?.protocol || 'openai',
        requestedModel: request.model,
        strategy: 'fusion',
        attempts,
        status: 502,
        latencyMs: totalMs,
        errorCode: 'fusion_all_failed',
        errorMessage: 'All fusion panel routes failed.',
      });
      throw new RelayError('All fusion panel routes failed.', { status: 502, code: 'fusion_all_failed' });
    }

    let finalResponse = successes[0].res;
    let selectedCandidate = successes[0].candidate;
    let synthesized = false;

    if (successes.length >= 2) {
      const judgeDirective = this.resolveDirective(settings.fusionJudgeModel, 'auto:quality');
      const judgeCandidate = this.selectCandidates(judgeDirective)[0] || successes[0].candidate;
      const originalUser = [...request.messages].reverse().find((m) => m.role === 'user')?.content || '';
      const panelText = successes
        .map((s, idx) => `Candidate ${idx + 1} (${s.candidate.provider.name}/${s.candidate.model}):\n${s.res.content}`)
        .join('\n\n---\n\n');

      const judgeStart = this.clock();
      try {
        const judgeRes = await this.invokeFn(judgeCandidate.provider, judgeCandidate.model, {
          ...request,
          stream: false,
          messages: [
            {
              role: 'system',
              content:
                'You are a careful response synthesizer. Combine the strongest, most accurate points from the candidate answers into one concise final answer without mentioning candidates.',
            },
            {
              role: 'user',
              content: `Original prompt:\n${originalUser}\n\nCandidate responses:\n${panelText}`,
            },
          ],
        });
        const judgeMs = this.clock() - judgeStart;
        this.breaker.recordSuccess(judgeCandidate.key);
        this.store.recordRouteOutcome({
          providerId: judgeCandidate.provider.id,
          model: judgeCandidate.model,
          ok: true,
          latencyMs: judgeMs,
          inputTokens: judgeRes.usage?.inputTokens || 0,
          outputTokens: judgeRes.usage?.outputTokens || 0,
          status: 200,
        });
        totalIn += judgeRes.usage?.inputTokens || 0;
        totalOut += judgeRes.usage?.outputTokens || 0;
        finalResponse = judgeRes;
        selectedCandidate = judgeCandidate;
        synthesized = true;
      } catch (judgeErr) {
        const judgeMs = this.clock() - judgeStart;
        this.breaker.recordFailure(judgeCandidate.key, judgeErr, {
          retryAfterMs: judgeErr?.retryAfterMs || 0,
        });
        this.store.recordRouteOutcome({
          providerId: judgeCandidate.provider.id,
          model: judgeCandidate.model,
          ok: false,
          latencyMs: judgeMs,
          status: judgeErr?.status || 502,
          error: judgeErr?.message,
        });
        // Gracefully keep the best individual response if the judge call fails.
        finalResponse = successes[0].res;
        selectedCandidate = successes[0].candidate;
      }
    }

    const totalMs = this.clock() - startedAt;
    this.store.logRequest({
      id: requestId,
      protocol: request.rawMeta?.protocol || 'openai',
      requestedModel: request.model,
      strategy: 'fusion',
      selectedProviderId: selectedCandidate.provider.id,
      selectedProviderName: selectedCandidate.provider.name,
      selectedModel: selectedCandidate.model,
      attempts,
      status: 200,
      latencyMs: totalMs,
      inputTokens: totalIn,
      outputTokens: totalOut,
    });

    return {
      ...finalResponse,
      id: requestId,
      usage: { inputTokens: totalIn, outputTokens: totalOut, totalTokens: totalIn + totalOut },
      meta: {
        strategy: 'fusion',
        panelSize: candidates.length,
        panelSuccesses: successes.length,
        synthesized,
        latencyMs: totalMs,
        route: `${selectedCandidate.provider.id}/${selectedCandidate.model}`,
      },
    };
  }

  /**
   * Opens a stream with pre-byte failover: if an upstream fails before any
   * content chunk is emitted, transparently retries the next candidate.
   */
  async openStream(request) {
    const settings = this.#syncBreakerSettings();
    const requestId = generateId('req');
    const startedAt = this.clock();
    const directive = this.resolveDirective(request.model, settings.defaultStrategy);

    if (directive.mode === 'fusion') {
      const fused = await this.#routeFusion(request, directive, settings, requestId, startedAt);
      async function* singleChunkStream() {
        if (fused.content) yield { type: 'delta', text: fused.content };
        yield {
          type: 'done',
          finishReason: fused.finishReason,
          usage: fused.usage,
          content: fused.content,
        };
      }
      return {
        requestId,
        model: fused.model,
        provider: fused.provider,
        meta: fused.meta,
        stream: singleChunkStream(),
      };
    }

    const candidates = this.selectCandidates(directive);
    if (candidates.length === 0) {
      const anyCandidates = this.selectCandidates(directive, { includeOpenCircuit: true });
      const msg =
        anyCandidates.length > 0
          ? 'All eligible routes are currently cooling down (circuit breaker open).'
          : 'No enabled provider route matches the requested model.';
      const status = anyCandidates.length > 0 ? 503 : 400;
      this.store.logRequest({
        id: requestId,
        protocol: request.rawMeta?.protocol || 'openai',
        requestedModel: request.model,
        strategy: directive.strategy,
        status,
        latencyMs: this.clock() - startedAt,
        errorCode: anyCandidates.length > 0 ? 'circuits_open' : 'no_route',
        errorMessage: msg,
      });
      throw new RelayError(msg, { status, code: anyCandidates.length > 0 ? 'circuits_open' : 'no_route' });
    }

    const attempts = [];
    let lastError = null;

    for (const candidate of candidates) {
      const attemptStart = this.clock();
      this.store.incrementDailyUsage(candidate.provider.id);
      try {
        const rawStream = await this.streamFn(candidate.provider, candidate.model, request);
        const store = this.store;
        const breaker = this.breaker;
        const clock = this.clock;
        const protocol = request.rawMeta?.protocol || 'openai';

        async function* wrappedStream() {
          let inputTokens = 0;
          let outputTokens = 0;
          try {
            for await (const evt of rawStream) {
              if (evt.type === 'done') {
                inputTokens = evt.usage?.inputTokens || 0;
                outputTokens = evt.usage?.outputTokens || 0;
              }
              yield evt;
            }
            const totalMs = clock() - startedAt;
            const attemptMs = clock() - attemptStart;
            breaker.recordSuccess(candidate.key);
            store.recordRouteOutcome({
              providerId: candidate.provider.id,
              model: candidate.model,
              ok: true,
              latencyMs: attemptMs,
              inputTokens,
              outputTokens,
              status: 200,
            });
            attempts.push({
              providerId: candidate.provider.id,
              providerName: candidate.provider.name,
              model: candidate.model,
              ok: true,
              status: 200,
              latencyMs: attemptMs,
            });
            store.logRequest({
              id: requestId,
              protocol,
              requestedModel: request.model,
              strategy: directive.strategy,
              selectedProviderId: candidate.provider.id,
              selectedProviderName: candidate.provider.name,
              selectedModel: candidate.model,
              attempts,
              status: 200,
              latencyMs: totalMs,
              inputTokens,
              outputTokens,
            });
          } catch (streamErr) {
            const attemptMs = clock() - attemptStart;
            breaker.recordFailure(candidate.key, streamErr, {
              retryAfterMs: streamErr?.retryAfterMs || 0,
            });
            store.recordRouteOutcome({
              providerId: candidate.provider.id,
              model: candidate.model,
              ok: false,
              latencyMs: attemptMs,
              status: streamErr?.status || 502,
              error: streamErr?.message,
            });
            attempts.push({
              providerId: candidate.provider.id,
              providerName: candidate.provider.name,
              model: candidate.model,
              ok: false,
              status: streamErr?.status || 502,
              latencyMs: attemptMs,
              error: String(streamErr?.message || streamErr).slice(0, 180),
            });
            store.logRequest({
              id: requestId,
              protocol,
              requestedModel: request.model,
              strategy: directive.strategy,
              selectedProviderId: candidate.provider.id,
              selectedProviderName: candidate.provider.name,
              selectedModel: candidate.model,
              attempts,
              status: streamErr?.status || 502,
              latencyMs: clock() - startedAt,
              errorCode: 'stream_interrupted',
              errorMessage: String(streamErr?.message || streamErr),
            });
            throw streamErr;
          }
        }

        return {
          requestId,
          model: candidate.model,
          provider: candidate.provider.name,
          meta: {
            strategy: directive.strategy,
            attempts: attempts.length + 1,
            failover: attempts.length > 0,
            route: `${candidate.provider.id}/${candidate.model}`,
          },
          stream: wrappedStream(),
        };
      } catch (err) {
        const attemptMs = this.clock() - attemptStart;
        const status = err?.status || 502;
        this.breaker.recordFailure(candidate.key, err, { retryAfterMs: err?.retryAfterMs || 0 });
        this.store.recordRouteOutcome({
          providerId: candidate.provider.id,
          model: candidate.model,
          ok: false,
          latencyMs: attemptMs,
          status,
          error: err?.message,
        });
        attempts.push({
          providerId: candidate.provider.id,
          providerName: candidate.provider.name,
          model: candidate.model,
          ok: false,
          status,
          latencyMs: attemptMs,
          error: String(err?.message || err).slice(0, 180),
        });
        lastError = err;
        if (err instanceof RelayError && !err.retryable) break;
      }
    }

    const totalMs = this.clock() - startedAt;
    this.store.logRequest({
      id: requestId,
      protocol: request.rawMeta?.protocol || 'openai',
      requestedModel: request.model,
      strategy: directive.strategy,
      attempts,
      status: lastError?.status || 502,
      latencyMs: totalMs,
      errorCode: lastError?.code || 'all_routes_failed',
      errorMessage: lastError?.message || 'All streaming routes failed.',
    });
    throw new RelayError(lastError?.message || 'All streaming routes failed.', {
      status: lastError?.status || 502,
      code: lastError?.code || 'all_routes_failed',
    });
  }
}
