import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  decryptSecret,
  encryptSecret,
  generateGatewayKey,
  generateId,
  hashToken,
  loadOrCreateMasterKey,
  maskSecret,
  verifyTokenHash,
} from './crypto.js';
import { ADAPTER_TYPES, ROUTING_STRATEGIES } from './presets.js';

function todayUtc() {
  return new Date().toISOString().slice(0, 10);
}

function parseJsonSafe(raw, fallback) {
  try {
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

const FORBIDDEN_HEADERS = new Set([
  'host',
  'content-length',
  'transfer-encoding',
  'connection',
  'keep-alive',
  'proxy-connection',
  'upgrade',
]);

function sanitizeHeaders(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  const clean = {};
  for (const [k, v] of Object.entries(input)) {
    const key = String(k).trim();
    if (!key || /[\r\n:]/.test(key) || FORBIDDEN_HEADERS.has(key.toLowerCase())) continue;
    clean[key] = String(v).replace(/[\r\n]+/g, ' ').trim();
  }
  return clean;
}

function isProvidedNumber(value) {
  return value !== undefined && value !== null && value !== '' && Number.isFinite(Number(value));
}

/**
 * SQLite-backed store with AES-256-GCM encryption for upstream API keys
 * and SHA-256 hashing for local gateway keys.
 */
export class RelayStore {
  constructor(dataDir, { masterKey = null, dbPath = null } = {}) {
    this.dataDir = dataDir;
    mkdirSync(dataDir, { recursive: true });

    if (masterKey) {
      this.masterKey = masterKey;
      this.masterKeySource = 'injected';
    } else {
      const loaded = loadOrCreateMasterKey(dataDir);
      this.masterKey = loaded.key;
      this.masterKeySource = loaded.source;
    }

    this.dbPath = dbPath ?? join(dataDir, 'relayweave.sqlite');
    this.db = new DatabaseSync(this.dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.#initSchema();
  }

  #initSchema() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS providers (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        adapter TEXT NOT NULL,
        base_url TEXT NOT NULL,
        encrypted_api_key TEXT NOT NULL DEFAULT '',
        key_preview TEXT NOT NULL DEFAULT '',
        models_json TEXT NOT NULL DEFAULT '[]',
        headers_json TEXT NOT NULL DEFAULT '{}',
        priority INTEGER NOT NULL DEFAULT 100,
        weight INTEGER NOT NULL DEFAULT 1,
        quality_score INTEGER NOT NULL DEFAULT 75,
        cost_per_1m REAL NOT NULL DEFAULT 0,
        daily_request_limit INTEGER NOT NULL DEFAULT 0,
        timeout_ms INTEGER NOT NULL DEFAULT 30000,
        enabled INTEGER NOT NULL DEFAULT 1,
        mock_behavior TEXT NOT NULL DEFAULT 'ok',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS gateway_keys (
        id TEXT PRIMARY KEY,
        label TEXT NOT NULL,
        key_prefix TEXT NOT NULL,
        key_hash TEXT NOT NULL UNIQUE,
        revoked INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        last_used_at TEXT
      );

      CREATE TABLE IF NOT EXISTS route_stats (
        provider_id TEXT NOT NULL,
        model TEXT NOT NULL,
        requests INTEGER NOT NULL DEFAULT 0,
        successes INTEGER NOT NULL DEFAULT 0,
        failures INTEGER NOT NULL DEFAULT 0,
        ewma_latency_ms REAL NOT NULL DEFAULT 0,
        input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0,
        last_status INTEGER,
        last_error TEXT,
        last_used_at TEXT,
        PRIMARY KEY (provider_id, model),
        FOREIGN KEY (provider_id) REFERENCES providers(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS daily_usage (
        provider_id TEXT NOT NULL,
        day TEXT NOT NULL,
        requests INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (provider_id, day),
        FOREIGN KEY (provider_id) REFERENCES providers(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS request_logs (
        id TEXT PRIMARY KEY,
        ts TEXT NOT NULL,
        protocol TEXT NOT NULL,
        requested_model TEXT NOT NULL,
        strategy TEXT NOT NULL,
        selected_provider_id TEXT,
        selected_provider_name TEXT,
        selected_model TEXT,
        attempts_json TEXT NOT NULL DEFAULT '[]',
        status INTEGER NOT NULL,
        latency_ms INTEGER NOT NULL,
        input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0,
        error_code TEXT,
        error_message TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_request_logs_ts ON request_logs(ts DESC);
    `);

    const defaults = {
      defaultStrategy: 'auto:fallback',
      fusionEnabled: 'true',
      fusionFanout: '3',
      fusionJudgeModel: 'auto:quality',
      circuitFailureThreshold: '3',
      circuitCooldownMs: '30000',
      maxBodyBytes: String(2 * 1024 * 1024),
      requireAuth: 'false',
    };
    const stmt = this.db.prepare(`
      INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES (?, ?, ?)
    `);
    const now = new Date().toISOString();
    for (const [key, value] of Object.entries(defaults)) {
      stmt.run(key, value, now);
    }
  }

  close() {
    this.db.close();
  }

  /* ---------- Settings ---------- */

  getSettings() {
    const rows = this.db.prepare('SELECT key, value FROM settings').all();
    const map = {};
    for (const row of rows) map[row.key] = row.value;
    return {
      defaultStrategy: ROUTING_STRATEGIES.includes(map.defaultStrategy)
        ? map.defaultStrategy
        : 'auto:fallback',
      fusionEnabled: map.fusionEnabled === 'true',
      fusionFanout: Math.max(2, Math.min(5, Number.parseInt(map.fusionFanout ?? '3', 10) || 3)),
      fusionJudgeModel: map.fusionJudgeModel || 'auto:quality',
      circuitFailureThreshold: Math.max(
        1,
        Math.min(20, Number.parseInt(map.circuitFailureThreshold ?? '3', 10) || 3),
      ),
      circuitCooldownMs: Math.max(
        1000,
        Math.min(600_000, Number.parseInt(map.circuitCooldownMs ?? '30000', 10) || 30_000),
      ),
      maxBodyBytes: Math.max(
        64 * 1024,
        Math.min(16 * 1024 * 1024, Number.parseInt(map.maxBodyBytes ?? String(2 * 1024 * 1024), 10)),
      ),
      requireAuth: map.requireAuth === 'true',
    };
  }

  updateSettings(patch = {}) {
    const current = this.getSettings();
    const next = { ...current };

    if (typeof patch.defaultStrategy === 'string' && ROUTING_STRATEGIES.includes(patch.defaultStrategy)) {
      next.defaultStrategy = patch.defaultStrategy;
    }
    if (typeof patch.fusionEnabled === 'boolean') {
      next.fusionEnabled = patch.fusionEnabled;
    }
    if (isProvidedNumber(patch.fusionFanout)) {
      next.fusionFanout = Math.max(2, Math.min(5, Math.round(Number(patch.fusionFanout))));
    }
    if (typeof patch.fusionJudgeModel === 'string' && patch.fusionJudgeModel.trim()) {
      next.fusionJudgeModel = patch.fusionJudgeModel.trim();
    }
    if (isProvidedNumber(patch.circuitFailureThreshold)) {
      next.circuitFailureThreshold = Math.max(
        1,
        Math.min(20, Math.round(Number(patch.circuitFailureThreshold))),
      );
    }
    if (isProvidedNumber(patch.circuitCooldownMs)) {
      next.circuitCooldownMs = Math.max(
        1000,
        Math.min(600_000, Math.round(Number(patch.circuitCooldownMs))),
      );
    }
    if (typeof patch.requireAuth === 'boolean') {
      next.requireAuth = patch.requireAuth;
    }

    const stmt = this.db.prepare(`
      INSERT INTO settings (key, value, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `);
    const now = new Date().toISOString();
    for (const [k, v] of Object.entries(next)) {
      stmt.run(k, String(v), now);
    }
    return this.getSettings();
  }

  /* ---------- Providers ---------- */

  #formatProvider(row, { includeSecret = false } = {}) {
    if (!row) return null;
    const provider = {
      id: row.id,
      name: row.name,
      adapter: row.adapter,
      baseUrl: row.base_url,
      hasApiKey: Boolean(row.encrypted_api_key),
      keyPreview: row.key_preview || '',
      models: parseJsonSafe(row.models_json, []),
      headers: parseJsonSafe(row.headers_json, {}),
      priority: row.priority,
      weight: row.weight,
      qualityScore: row.quality_score,
      costPer1M: row.cost_per_1m,
      dailyRequestLimit: row.daily_request_limit,
      timeoutMs: row.timeout_ms,
      enabled: row.enabled === 1,
      mockBehavior: row.mock_behavior || 'ok',
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
    if (includeSecret) {
      provider.apiKey = row.encrypted_api_key
        ? decryptSecret(row.encrypted_api_key, this.masterKey)
        : '';
    }
    return provider;
  }

  listProviders({ includeSecret = false, enabledOnly = false } = {}) {
    const sql = enabledOnly
      ? 'SELECT * FROM providers WHERE enabled = 1 ORDER BY priority ASC, name ASC'
      : 'SELECT * FROM providers ORDER BY priority ASC, name ASC';
    const rows = this.db.prepare(sql).all();
    return rows.map((r) => this.#formatProvider(r, { includeSecret }));
  }

  getProvider(id, { includeSecret = false } = {}) {
    const row = this.db.prepare('SELECT * FROM providers WHERE id = ?').get(id);
    return this.#formatProvider(row, { includeSecret });
  }

  createProvider(input) {
    const name = String(input.name ?? '').trim();
    if (!name) throw new Error('Provider name is required.');
    const adapter = ADAPTER_TYPES.includes(input.adapter) ? input.adapter : 'openai-compatible';
    const baseUrl = String(input.baseUrl ?? (adapter === 'mock' ? 'mock://local' : '')).trim().replace(/\/+$/, '');
    if (!baseUrl) throw new Error('Provider baseUrl is required.');
    if (adapter !== 'mock' && !/^https?:\/\//i.test(baseUrl)) {
      throw new Error('Provider baseUrl must start with http:// or https://');
    }

    const models = Array.isArray(input.models)
      ? input.models.map((m) => String(m).trim()).filter(Boolean)
      : String(input.models ?? '')
          .split(',')
          .map((m) => m.trim())
          .filter(Boolean);
    if (models.length === 0) throw new Error('At least one model name is required.');

    const rawKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
    const encryptedKey = rawKey ? encryptSecret(rawKey, this.masterKey) : '';
    const keyPreview = rawKey ? maskSecret(rawKey) : '';

    const id = input.id && /^[a-z0-9_-]+$/i.test(input.id) ? input.id : generateId('prv');
    const now = new Date().toISOString();

    this.db
      .prepare(`
        INSERT INTO providers (
          id, name, adapter, base_url, encrypted_api_key, key_preview,
          models_json, headers_json, priority, weight, quality_score, cost_per_1m,
          daily_request_limit, timeout_ms, enabled, mock_behavior, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        id,
        name,
        adapter,
        baseUrl,
        encryptedKey,
        keyPreview,
        JSON.stringify(models),
        JSON.stringify(sanitizeHeaders(input.headers)),
        Number.isFinite(Number(input.priority)) ? Math.round(Number(input.priority)) : 100,
        Math.max(1, Number.isFinite(Number(input.weight)) ? Math.round(Number(input.weight)) : 1),
        Math.max(0, Math.min(100, Number.isFinite(Number(input.qualityScore)) ? Math.round(Number(input.qualityScore)) : 75)),
        Math.max(0, Number.isFinite(Number(input.costPer1M)) ? Number(input.costPer1M) : 0),
        Math.max(0, Number.isFinite(Number(input.dailyRequestLimit)) ? Math.round(Number(input.dailyRequestLimit)) : 0),
        Math.max(500, Math.min(300_000, Number.isFinite(Number(input.timeoutMs)) ? Math.round(Number(input.timeoutMs)) : 30_000)),
        input.enabled === false ? 0 : 1,
        typeof input.mockBehavior === 'string' ? input.mockBehavior : 'ok',
        now,
        now,
      );

    return this.getProvider(id);
  }

  updateProvider(id, patch = {}) {
    const existingRow = this.db.prepare('SELECT * FROM providers WHERE id = ?').get(id);
    if (!existingRow) return null;

    const name = patch.name !== undefined ? String(patch.name).trim() : existingRow.name;
    if (!name) throw new Error('Provider name cannot be empty.');

    const adapter =
      patch.adapter !== undefined && ADAPTER_TYPES.includes(patch.adapter)
        ? patch.adapter
        : existingRow.adapter;

    const baseUrl =
      patch.baseUrl !== undefined
        ? String(patch.baseUrl).trim().replace(/\/+$/, '')
        : existingRow.base_url;
    if (adapter !== 'mock' && !/^https?:\/\//i.test(baseUrl)) {
      throw new Error('Provider baseUrl must start with http:// or https://');
    }

    let encryptedKey = existingRow.encrypted_api_key;
    let keyPreview = existingRow.key_preview;
    if (patch.clearApiKey === true) {
      encryptedKey = '';
      keyPreview = '';
    } else if (typeof patch.apiKey === 'string' && patch.apiKey.trim() !== '') {
      const trimmed = patch.apiKey.trim();
      encryptedKey = encryptSecret(trimmed, this.masterKey);
      keyPreview = maskSecret(trimmed);
    }

    let modelsJson = existingRow.models_json;
    if (patch.models !== undefined) {
      const models = Array.isArray(patch.models)
        ? patch.models.map((m) => String(m).trim()).filter(Boolean)
        : String(patch.models)
            .split(',')
            .map((m) => m.trim())
            .filter(Boolean);
      if (models.length === 0) throw new Error('At least one model name is required.');
      modelsJson = JSON.stringify(models);
    }

    const headersJson =
      patch.headers && typeof patch.headers === 'object'
        ? JSON.stringify(sanitizeHeaders(patch.headers))
        : existingRow.headers_json;

    this.db
      .prepare(`
        UPDATE providers SET
          name = ?, adapter = ?, base_url = ?, encrypted_api_key = ?, key_preview = ?,
          models_json = ?, headers_json = ?, priority = ?, weight = ?, quality_score = ?,
          cost_per_1m = ?, daily_request_limit = ?, timeout_ms = ?, enabled = ?,
          mock_behavior = ?, updated_at = ?
        WHERE id = ?
      `)
      .run(
        name,
        adapter,
        baseUrl,
        encryptedKey,
        keyPreview,
        modelsJson,
        headersJson,
        patch.priority !== undefined ? Math.round(Number(patch.priority)) : existingRow.priority,
        patch.weight !== undefined ? Math.max(1, Math.round(Number(patch.weight))) : existingRow.weight,
        patch.qualityScore !== undefined
          ? Math.max(0, Math.min(100, Math.round(Number(patch.qualityScore))))
          : existingRow.quality_score,
        patch.costPer1M !== undefined ? Math.max(0, Number(patch.costPer1M)) : existingRow.cost_per_1m,
        patch.dailyRequestLimit !== undefined
          ? Math.max(0, Math.round(Number(patch.dailyRequestLimit)))
          : existingRow.daily_request_limit,
        patch.timeoutMs !== undefined
          ? Math.max(500, Math.min(300_000, Math.round(Number(patch.timeoutMs))))
          : existingRow.timeout_ms,
        patch.enabled !== undefined ? (patch.enabled ? 1 : 0) : existingRow.enabled,
        patch.mockBehavior !== undefined ? String(patch.mockBehavior) : existingRow.mock_behavior,
        new Date().toISOString(),
        id,
      );

    return this.getProvider(id);
  }

  deleteProvider(id) {
    const info = this.db.prepare('DELETE FROM providers WHERE id = ?').run(id);
    return info.changes > 0;
  }

  /* ---------- Gateway Keys ---------- */

  createGatewayKey(label = 'Default Key') {
    const plainKey = generateGatewayKey('rw');
    const id = generateId('key');
    const prefix = plainKey.slice(0, 10) + '…' + plainKey.slice(-4);
    const now = new Date().toISOString();
    this.db
      .prepare(`
        INSERT INTO gateway_keys (id, label, key_prefix, key_hash, revoked, created_at)
        VALUES (?, ?, ?, ?, 0, ?)
      `)
      .run(id, String(label).trim() || 'Default Key', prefix, hashToken(plainKey), now);
    return {
      id,
      label: String(label).trim() || 'Default Key',
      keyPrefix: prefix,
      apiKey: plainKey, // returned once at creation time only
      revoked: false,
      createdAt: now,
    };
  }

  listGatewayKeys() {
    return this.db
      .prepare(
        'SELECT id, label, key_prefix AS keyPrefix, revoked, created_at AS createdAt, last_used_at AS lastUsedAt FROM gateway_keys ORDER BY created_at DESC',
      )
      .all()
      .map((row) => ({ ...row, revoked: row.revoked === 1 }));
  }

  revokeGatewayKey(id) {
    const info = this.db.prepare('UPDATE gateway_keys SET revoked = 1 WHERE id = ?').run(id);
    return info.changes > 0;
  }

  verifyGatewayKey(candidate) {
    if (!candidate || typeof candidate !== 'string') return null;
    const rows = this.db
      .prepare('SELECT id, label, key_hash FROM gateway_keys WHERE revoked = 0')
      .all();
    for (const row of rows) {
      if (verifyTokenHash(candidate, row.key_hash)) {
        this.db
          .prepare('UPDATE gateway_keys SET last_used_at = ? WHERE id = ?')
          .run(new Date().toISOString(), row.id);
        return { id: row.id, label: row.label };
      }
    }
    return null;
  }

  /* ---------- Daily Usage & Route Stats ---------- */

  getDailyUsage(providerId, day = todayUtc()) {
    const row = this.db
      .prepare('SELECT requests FROM daily_usage WHERE provider_id = ? AND day = ?')
      .get(providerId, day);
    return row ? row.requests : 0;
  }

  getAllDailyUsage(day = todayUtc()) {
    const rows = this.db
      .prepare('SELECT provider_id, requests FROM daily_usage WHERE day = ?')
      .all(day);
    const map = new Map();
    for (const r of rows) map.set(r.provider_id, r.requests);
    return map;
  }

  incrementDailyUsage(providerId, day = todayUtc()) {
    this.db
      .prepare(`
        INSERT INTO daily_usage (provider_id, day, requests)
        VALUES (?, ?, 1)
        ON CONFLICT(provider_id, day) DO UPDATE SET requests = requests + 1
      `)
      .run(providerId, day);
  }

  recordRouteOutcome({ providerId, model, ok, latencyMs, inputTokens = 0, outputTokens = 0, status = 200, error = null }) {
    const existing = this.db
      .prepare('SELECT * FROM route_stats WHERE provider_id = ? AND model = ?')
      .get(providerId, model);

    const alpha = 0.25;
    const prevEwma = existing?.ewma_latency_ms || 0;
    const nextEwma =
      prevEwma > 0 && ok
        ? Math.round((prevEwma * (1 - alpha) + latencyMs * alpha) * 100) / 100
        : ok
          ? latencyMs
          : prevEwma;
    const now = new Date().toISOString();

    this.db
      .prepare(`
        INSERT INTO route_stats (
          provider_id, model, requests, successes, failures, ewma_latency_ms,
          input_tokens, output_tokens, last_status, last_error, last_used_at
        ) VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(provider_id, model) DO UPDATE SET
          requests = requests + 1,
          successes = successes + excluded.successes,
          failures = failures + excluded.failures,
          ewma_latency_ms = excluded.ewma_latency_ms,
          input_tokens = input_tokens + excluded.input_tokens,
          output_tokens = output_tokens + excluded.output_tokens,
          last_status = excluded.last_status,
          last_error = excluded.last_error,
          last_used_at = excluded.last_used_at
      `)
      .run(
        providerId,
        model,
        ok ? 1 : 0,
        ok ? 0 : 1,
        nextEwma,
        inputTokens,
        outputTokens,
        status,
        error ? String(error).slice(0, 240) : null,
        now,
      );
  }

  getRouteStats() {
    const rows = this.db.prepare('SELECT * FROM route_stats').all();
    const map = new Map();
    for (const r of rows) {
      map.set(`${r.provider_id}::${r.model}`, {
        providerId: r.provider_id,
        model: r.model,
        requests: r.requests,
        successes: r.successes,
        failures: r.failures,
        ewmaLatencyMs: r.ewma_latency_ms,
        inputTokens: r.input_tokens,
        outputTokens: r.output_tokens,
        lastStatus: r.last_status,
        lastError: r.last_error,
        lastUsedAt: r.last_used_at,
      });
    }
    return map;
  }

  /* ---------- Request Logs (no prompts or secrets stored) ---------- */

  logRequest(entry) {
    const id = entry.id || generateId('req');
    this.db
      .prepare(`
        INSERT INTO request_logs (
          id, ts, protocol, requested_model, strategy,
          selected_provider_id, selected_provider_name, selected_model,
          attempts_json, status, latency_ms, input_tokens, output_tokens,
          error_code, error_message
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        id,
        entry.ts || new Date().toISOString(),
        entry.protocol || 'openai',
        entry.requestedModel || 'auto',
        entry.strategy || 'auto:fallback',
        entry.selectedProviderId || null,
        entry.selectedProviderName || null,
        entry.selectedModel || null,
        JSON.stringify(entry.attempts || []),
        entry.status ?? 200,
        Math.round(entry.latencyMs ?? 0),
        entry.inputTokens ?? 0,
        entry.outputTokens ?? 0,
        entry.errorCode || null,
        entry.errorMessage ? String(entry.errorMessage).slice(0, 300) : null,
      );
    // Periodically bound table size to latest 2,000 rows without scanning on every write.
    this._logInsertCount = (this._logInsertCount || 0) + 1;
    if (this._logInsertCount % 50 === 0) {
      this.db
        .prepare(
          'DELETE FROM request_logs WHERE rowid NOT IN (SELECT rowid FROM request_logs ORDER BY ts DESC LIMIT 2000)',
        )
        .run();
    }
    return id;
  }

  listRequestLogs({ limit = 50, statusFilter = null } = {}) {
    const bounded = Math.max(1, Math.min(200, Number(limit) || 50));
    let rows;
    if (statusFilter === 'error') {
      rows = this.db
        .prepare('SELECT * FROM request_logs WHERE status >= 400 ORDER BY ts DESC LIMIT ?')
        .all(bounded);
    } else if (statusFilter === 'ok') {
      rows = this.db
        .prepare('SELECT * FROM request_logs WHERE status < 400 ORDER BY ts DESC LIMIT ?')
        .all(bounded);
    } else {
      rows = this.db.prepare('SELECT * FROM request_logs ORDER BY ts DESC LIMIT ?').all(bounded);
    }
    return rows.map((r) => ({
      id: r.id,
      ts: r.ts,
      protocol: r.protocol,
      requestedModel: r.requested_model,
      strategy: r.strategy,
      selectedProviderId: r.selected_provider_id,
      selectedProviderName: r.selected_provider_name,
      selectedModel: r.selected_model,
      attempts: parseJsonSafe(r.attempts_json, []),
      status: r.status,
      latencyMs: r.latency_ms,
      inputTokens: r.input_tokens,
      outputTokens: r.output_tokens,
      errorCode: r.error_code,
      errorMessage: r.error_message,
    }));
  }

  getSummaryMetrics() {
    const agg = this.db
      .prepare(`
        SELECT
          COUNT(*) AS totalRequests,
          SUM(CASE WHEN status < 400 THEN 1 ELSE 0 END) AS okRequests,
          SUM(CASE WHEN status >= 400 THEN 1 ELSE 0 END) AS errorRequests,
          AVG(latency_ms) AS avgLatencyMs,
          SUM(input_tokens) AS totalInputTokens,
          SUM(output_tokens) AS totalOutputTokens
        FROM request_logs
      `)
      .get();
    const recentSeries = this.db
      .prepare(
        'SELECT ts, latency_ms AS latencyMs, status FROM request_logs ORDER BY ts DESC LIMIT 40',
      )
      .all()
      .reverse();
    return {
      totalRequests: agg.totalRequests || 0,
      okRequests: agg.okRequests || 0,
      errorRequests: agg.errorRequests || 0,
      successRate: agg.totalRequests ? Math.round(((agg.okRequests || 0) / agg.totalRequests) * 1000) / 10 : 100,
      avgLatencyMs: agg.avgLatencyMs ? Math.round(agg.avgLatencyMs) : 0,
      totalInputTokens: agg.totalInputTokens || 0,
      totalOutputTokens: agg.totalOutputTokens || 0,
      recentSeries,
    };
  }

  /**
   * Seeds deterministic local mock providers for instant offline demo & evaluation.
   */
  seedDemoProviders() {
    if (this.listProviders().length > 0) return [];
    const created = [
      this.createProvider({
        id: 'demo-flaky-edge',
        name: 'Demo Edge (Simulated 429)',
        adapter: 'mock',
        baseUrl: 'mock://local',
        models: ['mock-fast'],
        priority: 10,
        qualityScore: 76,
        costPer1M: 0.05,
        mockBehavior: 'rate-limit',
      }),
      this.createProvider({
        id: 'demo-fast-local',
        name: 'Demo Fast Route',
        adapter: 'mock',
        baseUrl: 'mock://local',
        models: ['mock-fast', 'mock-smart'],
        priority: 20,
        qualityScore: 84,
        costPer1M: 0.15,
        mockBehavior: 'ok-fast',
      }),
      this.createProvider({
        id: 'demo-deep-judge',
        name: 'Demo Quality Route',
        adapter: 'mock',
        baseUrl: 'mock://local',
        models: ['mock-smart'],
        priority: 30,
        qualityScore: 95,
        costPer1M: 0.9,
        mockBehavior: 'ok-smart',
      }),
    ];
    return created;
  }
}
