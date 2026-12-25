import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hashToken, verifyTokenHash } from './crypto.js';
import { invokeProvider } from './adapters/index.js';
import {
  formatAnthropicResponse,
  formatAnthropicSseEvent,
  parseAnthropicRequest,
} from './adapters/anthropic.js';
import { formatOllamaResponse, parseOllamaRequest } from './adapters/ollama.js';
import {
  formatOpenAIResponse,
  formatOpenAIStreamChunk,
  parseOpenAIRequest,
} from './adapters/openai.js';
import { RelayError } from './ir.js';
import { PROVIDER_PRESETS, ROUTING_STRATEGIES } from './presets.js';
import { RelayRouter } from './router.js';

const PUBLIC_DIR = join(dirname(fileURLToPath(import.meta.url)), 'public');
const PACKAGE_VERSION = (() => {
  try {
    const pkgPath = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'package.json');
    return JSON.parse(readFileSync(pkgPath, 'utf8')).version || '0.2.0';
  } catch {
    return '0.2.0';
  }
})();

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

const STATIC_CACHE = new Map();

function loadStaticFile(relPath) {
  const safePath = resolve(PUBLIC_DIR, relPath);
  const publicPrefix = PUBLIC_DIR.endsWith(sep) ? PUBLIC_DIR : PUBLIC_DIR + sep;
  if (safePath === PUBLIC_DIR || !safePath.startsWith(publicPrefix)) return null;
  try {
    if (process.env.RELAYWEAVE_DEV !== '1' && STATIC_CACHE.has(safePath)) {
      return STATIC_CACHE.get(safePath);
    }
    const content = readFileSync(safePath);
    const mime = MIME_TYPES[extname(safePath)] || 'application/octet-stream';
    const entry = { content, mime };
    STATIC_CACHE.set(safePath, entry);
    return entry;
  } catch {
    return null;
  }
}

function setSecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'",
  );
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
  });
  res.end(body);
}

function sendError(res, protocol, err) {
  const status = err?.status && err.status >= 400 && err.status < 600 ? err.status : 500;
  const message = err?.message || 'Internal server error';
  const code = err?.code || 'internal_error';

  if (protocol === 'anthropic') {
    return sendJson(res, status, {
      type: 'error',
      error: { type: code, message },
    });
  }
  return sendJson(res, status, {
    error: { message, type: code, code },
  });
}

async function readJsonBody(req, maxBytes) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) {
      throw new RelayError(`Request body exceeds ${maxBytes} bytes limit.`, {
        status: 413,
        code: 'payload_too_large',
      });
    }
    chunks.push(chunk);
  }
  if (chunks.length === 0) return {};
  const text = Buffer.concat(chunks).toString('utf8');
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new RelayError('Request body must be valid JSON.', {
      status: 400,
      code: 'invalid_json',
    });
  }
}

function extractBearerOrKey(req) {
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  const xApiKey = req.headers['x-api-key'];
  if (typeof xApiKey === 'string' && xApiKey.trim()) {
    return xApiKey.trim();
  }
  return '';
}

function isLoopbackAddress(remoteAddress) {
  return (
    remoteAddress === '127.0.0.1' ||
    remoteAddress === '::1' ||
    remoteAddress === '::ffff:127.0.0.1'
  );
}

function formatPrometheus(store, router) {
  const summary = store.getSummaryMetrics();
  const routeStats = store.getRouteStats();
  const circuits = router.breaker.snapshot();
  const lines = [
    '# HELP relayweave_requests_total Total gateway requests logged.',
    '# TYPE relayweave_requests_total counter',
    `relayweave_requests_total{status="ok"} ${summary.okRequests}`,
    `relayweave_requests_total{status="error"} ${summary.errorRequests}`,
    '# HELP relayweave_latency_avg_ms Average gateway latency in milliseconds.',
    '# TYPE relayweave_latency_avg_ms gauge',
    `relayweave_latency_avg_ms ${summary.avgLatencyMs}`,
    '# HELP relayweave_tokens_total Total tokens recorded by the gateway.',
    '# TYPE relayweave_tokens_total counter',
    `relayweave_tokens_total{direction="input"} ${summary.totalInputTokens}`,
    `relayweave_tokens_total{direction="output"} ${summary.totalOutputTokens}`,
    '# HELP relayweave_route_ewma_latency_ms Exponential moving average latency per route.',
    '# TYPE relayweave_route_ewma_latency_ms gauge',
  ];
  const esc = (v) =>
    String(v).replaceAll('\\', '\\\\').replaceAll('"', '\\"').replaceAll('\n', '\\n');
  for (const stat of routeStats.values()) {
    lines.push(
      `relayweave_route_ewma_latency_ms{provider="${esc(stat.providerId)}",model="${esc(stat.model)}"} ${stat.ewmaLatencyMs}`,
    );
  }
  lines.push('# HELP relayweave_circuit_open Circuit breaker open state (1=open, 0=closed/half-open).');
  lines.push('# TYPE relayweave_circuit_open gauge');
  for (const [key, c] of Object.entries(circuits)) {
    const sepIdx = key.indexOf('::');
    const providerId = sepIdx === -1 ? key : key.slice(0, sepIdx);
    const model = sepIdx === -1 ? '' : key.slice(sepIdx + 2);
    lines.push(
      `relayweave_circuit_open{provider="${esc(providerId)}",model="${esc(model)}"} ${c.status === 'open' ? 1 : 0}`,
    );
  }
  return lines.join('\n') + '\n';
}

/**
 * Creates the local-first RelayWeave HTTP server serving OpenAI, Anthropic, Ollama,
 * Prometheus metrics, admin APIs, and the bilingual EN/FA dashboard.
 */
export function createRelayServer(store, { router = null, adminToken = null, allowRemoteAdmin = false } = {}) {
  const activeRouter = router ?? new RelayRouter(store);

  function requireGatewayAuth(req) {
    const settings = store.getSettings();
    const token = extractBearerOrKey(req);
    if (!settings.requireAuth) {
      // Even if auth is optional, verify a supplied token so invalid keys fail loudly.
      if (token && !store.verifyGatewayKey(token)) {
        throw new RelayError('Invalid RelayWeave gateway API key.', {
          status: 401,
          code: 'invalid_api_key',
        });
      }
      return;
    }
    if (!token || !store.verifyGatewayKey(token)) {
      throw new RelayError('Missing or invalid RelayWeave gateway API key.', {
        status: 401,
        code: 'unauthorized',
      });
    }
  }

  function requireAdminAccess(req) {
    if (adminToken) {
      const provided = String(extractBearerOrKey(req) || req.headers['x-relayweave-admin'] || '');
      if (!provided || !verifyTokenHash(provided, hashToken(adminToken))) {
        throw new RelayError('Admin token required.', { status: 401, code: 'admin_unauthorized' });
      }
      return;
    }
    if (!allowRemoteAdmin && !isLoopbackAddress(req.socket?.remoteAddress || '')) {
      throw new RelayError('Admin API is restricted to localhost unless an admin token is configured.', {
        status: 403,
        code: 'admin_forbidden',
      });
    }
    // Strict cross-origin CSRF protection for state-changing browser calls.
    const method = req.method || 'GET';
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) && req.headers.origin) {
      const host = String(req.headers.host || '');
      let originHost = '';
      try {
        originHost = new URL(String(req.headers.origin)).host;
      } catch {
        throw new RelayError('Invalid Origin header.', { status: 403, code: 'csrf_blocked' });
      }
      if (host && originHost !== host) {
        throw new RelayError('Cross-origin admin mutation blocked.', {
          status: 403,
          code: 'csrf_blocked',
        });
      }
    }
  }

  const server = createServer(async (req, res) => {
    setSecurityHeaders(res);

    let parsedUrl;
    try {
      parsedUrl = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
    } catch {
      return sendError(res, 'openai', new RelayError('Malformed request URL or Host header.', { status: 400, code: 'bad_request' }));
    }
    const pathname = parsedUrl.pathname;
    const method = req.method || 'GET';
    const settings = store.getSettings();

    let protocol = 'openai';
    try {
      /* ---------- Health & Prometheus ---------- */
      if (method === 'GET' && pathname === '/health') {
        const providers = store.listProviders({ enabledOnly: true });
        return sendJson(res, 200, {
          status: 'ok',
          service: 'relayweave',
          version: PACKAGE_VERSION,
          enabledProviders: providers.length,
          uptimeSec: Math.round(process.uptime()),
        });
      }

      if (method === 'GET' && pathname === '/metrics') {
        const text = formatPrometheus(store, activeRouter);
        res.writeHead(200, {
          'content-type': 'text/plain; version=0.0.4; charset=utf-8',
          'content-length': Buffer.byteLength(text),
        });
        return res.end(text);
      }

      /* ---------- OpenAI-compatible API ---------- */
      if (method === 'GET' && pathname === '/v1/models') {
        requireGatewayAuth(req);
        return sendJson(res, 200, {
          object: 'list',
          data: activeRouter.listPublicModels(),
        });
      }

      if (method === 'POST' && pathname === '/v1/chat/completions') {
        protocol = 'openai';
        requireGatewayAuth(req);
        const body = await readJsonBody(req, settings.maxBodyBytes);
        const canonicalReq = parseOpenAIRequest(body);

        if (canonicalReq.stream) {
          const opened = await activeRouter.openStream(canonicalReq);
          res.writeHead(200, {
            'content-type': 'text/event-stream; charset=utf-8',
            'cache-control': 'no-cache, no-transform',
            connection: 'keep-alive',
            'x-relayweave-route': opened.meta.route || '',
            'x-relayweave-strategy': opened.meta.strategy || '',
          });
          res.write(
            formatOpenAIStreamChunk({
              id: opened.requestId,
              model: opened.model,
              delta: '',
              role: 'assistant',
            }),
          );
          try {
            for await (const evt of opened.stream) {
              if (evt.type === 'delta') {
                res.write(
                  formatOpenAIStreamChunk({
                    id: opened.requestId,
                    model: opened.model,
                    delta: evt.text,
                  }),
                );
              } else if (evt.type === 'done') {
                res.write(
                  formatOpenAIStreamChunk({
                    id: opened.requestId,
                    model: opened.model,
                    finishReason: evt.finishReason || 'stop',
                  }),
                );
              }
            }
            res.write('data: [DONE]\n\n');
          } catch (streamErr) {
            res.write(`data: ${JSON.stringify({ error: { message: streamErr.message } })}\n\n`);
          }
          return res.end();
        }

        const result = await activeRouter.route(canonicalReq);
        res.setHeader('x-relayweave-route', result.meta?.route || '');
        res.setHeader('x-relayweave-strategy', result.meta?.strategy || '');
        return sendJson(res, 200, formatOpenAIResponse(result));
      }

      /* ---------- Anthropic Messages-compatible API ---------- */
      if (method === 'POST' && pathname === '/v1/messages') {
        protocol = 'anthropic';
        requireGatewayAuth(req);
        const body = await readJsonBody(req, settings.maxBodyBytes);
        const canonicalReq = parseAnthropicRequest(body);

        if (canonicalReq.stream) {
          const opened = await activeRouter.openStream(canonicalReq);
          res.writeHead(200, {
            'content-type': 'text/event-stream; charset=utf-8',
            'cache-control': 'no-cache, no-transform',
            connection: 'keep-alive',
            'x-relayweave-route': opened.meta.route || '',
          });
          res.write(
            formatAnthropicSseEvent('message_start', {
              type: 'message_start',
              message: {
                id: opened.requestId,
                type: 'message',
                role: 'assistant',
                model: opened.model,
                content: [],
                stop_reason: null,
                usage: { input_tokens: 0, output_tokens: 0 },
              },
            }),
          );
          res.write(
            formatAnthropicSseEvent('content_block_start', {
              type: 'content_block_start',
              index: 0,
              content_block: { type: 'text', text: '' },
            }),
          );
          try {
            for await (const evt of opened.stream) {
              if (evt.type === 'delta') {
                res.write(
                  formatAnthropicSseEvent('content_block_delta', {
                    type: 'content_block_delta',
                    index: 0,
                    delta: { type: 'text_delta', text: evt.text },
                  }),
                );
              } else if (evt.type === 'done') {
                res.write(
                  formatAnthropicSseEvent('content_block_stop', {
                    type: 'content_block_stop',
                    index: 0,
                  }),
                );
                res.write(
                  formatAnthropicSseEvent('message_delta', {
                    type: 'message_delta',
                    delta: {
                      stop_reason: evt.finishReason === 'length' ? 'max_tokens' : 'end_turn',
                      stop_sequence: null,
                    },
                    usage: { output_tokens: evt.usage?.outputTokens || 0 },
                  }),
                );
                res.write(
                  formatAnthropicSseEvent('message_stop', { type: 'message_stop' }),
                );
              }
            }
          } catch (streamErr) {
            res.write(
              formatAnthropicSseEvent('error', {
                type: 'error',
                error: { type: 'stream_error', message: streamErr.message },
              }),
            );
          }
          return res.end();
        }

        const result = await activeRouter.route(canonicalReq);
        res.setHeader('x-relayweave-route', result.meta?.route || '');
        return sendJson(res, 200, formatAnthropicResponse(result));
      }

      /* ---------- Ollama-compatible API ---------- */
      if (method === 'GET' && pathname === '/api/tags') {
        requireGatewayAuth(req);
        const models = activeRouter.listPublicModels().map((m) => ({
          name: m.id,
          model: m.id,
          modified_at: new Date().toISOString(),
          size: 0,
          details: { family: m.owned_by },
        }));
        return sendJson(res, 200, { models });
      }

      if (method === 'POST' && pathname === '/api/chat') {
        protocol = 'ollama';
        requireGatewayAuth(req);
        const body = await readJsonBody(req, settings.maxBodyBytes);
        const canonicalReq = parseOllamaRequest(body);

        if (canonicalReq.stream) {
          const opened = await activeRouter.openStream(canonicalReq);
          res.writeHead(200, {
            'content-type': 'application/x-ndjson; charset=utf-8',
            'cache-control': 'no-cache',
          });
          try {
            for await (const evt of opened.stream) {
              if (evt.type === 'delta') {
                res.write(
                  JSON.stringify({
                    model: opened.model,
                    created_at: new Date().toISOString(),
                    message: { role: 'assistant', content: evt.text },
                    done: false,
                  }) + '\n',
                );
              } else if (evt.type === 'done') {
                res.write(
                  JSON.stringify({
                    model: opened.model,
                    created_at: new Date().toISOString(),
                    message: { role: 'assistant', content: '' },
                    done: true,
                    done_reason: evt.finishReason === 'length' ? 'length' : 'stop',
                    prompt_eval_count: evt.usage?.inputTokens || 0,
                    eval_count: evt.usage?.outputTokens || 0,
                  }) + '\n',
                );
              }
            }
          } catch (streamErr) {
            res.write(
              JSON.stringify({
                model: opened.model,
                error: streamErr?.message || 'stream interrupted',
                done: true,
              }) + '\n',
            );
          }
          return res.end();
        }

        const result = await activeRouter.route(canonicalReq);
        return sendJson(res, 200, formatOllamaResponse(result));
      }

      /* ---------- Admin Dashboard APIs ---------- */
      if (pathname.startsWith('/api/')) {
        requireAdminAccess(req);

        if (method === 'GET' && pathname === '/api/overview') {
          const providers = store.listProviders();
          const stats = store.getRouteStats();
          const usage = store.getAllDailyUsage();
          const circuits = activeRouter.breaker.snapshot();
          const summary = store.getSummaryMetrics();

          const enrichedProviders = providers.map((p) => {
            const routeStates = p.models.map((m) => {
              const key = `${p.id}::${m}`;
              return {
                model: m,
                stat: stats.get(key) || null,
                circuit: circuits[key] || { status: 'closed', consecutiveFailures: 0, remainingMs: 0 },
              };
            });
            return {
              ...p,
              dailyUsed: usage.get(p.id) || 0,
              routes: routeStates,
            };
          });

          return sendJson(res, 200, {
            summary,
            settings,
            strategies: ROUTING_STRATEGIES,
            presets: PROVIDER_PRESETS,
            providers: enrichedProviders,
            gatewayKeys: store.listGatewayKeys(),
            circuits,
          });
        }

        if (method === 'GET' && pathname === '/api/providers') {
          return sendJson(res, 200, { providers: store.listProviders() });
        }

        if (method === 'POST' && pathname === '/api/providers') {
          const body = await readJsonBody(req, settings.maxBodyBytes);
          const created = store.createProvider(body);
          return sendJson(res, 201, { provider: created });
        }

        const providerMatch = pathname.match(/^\/api\/providers\/([a-zA-Z0-9_-]+)(\/test)?$/);
        if (providerMatch) {
          const providerId = providerMatch[1];
          const isTest = Boolean(providerMatch[2]);

          if (method === 'POST' && isTest) {
            const provider = store.getProvider(providerId, { includeSecret: true });
            if (!provider) return sendError(res, 'openai', new RelayError('Provider not found.', { status: 404 }));
            const model = provider.models[0];
            if (!model) {
              return sendJson(res, 200, { ok: false, latencyMs: 0, error: 'Provider has no configured models.' });
            }
            const t0 = Date.now();
            try {
              const testRes = await invokeProvider(provider, model, {
                model,
                messages: [{ role: 'user', content: 'Respond with OK.' }],
                maxTokens: 16,
                stream: false,
              });
              activeRouter.breaker.reset(`${provider.id}::${model}`);
              return sendJson(res, 200, {
                ok: true,
                model,
                latencyMs: Date.now() - t0,
                preview: String(testRes.content || '').slice(0, 120),
              });
            } catch (err) {
              return sendJson(res, 200, {
                ok: false,
                model,
                latencyMs: Date.now() - t0,
                status: err?.status || 502,
                error: err?.message || 'Test failed',
              });
            }
          }

          if (method === 'PATCH') {
            const body = await readJsonBody(req, settings.maxBodyBytes);
            const updated = store.updateProvider(providerId, body);
            if (!updated) return sendError(res, 'openai', new RelayError('Provider not found.', { status: 404 }));
            return sendJson(res, 200, { provider: updated });
          }

          if (method === 'DELETE') {
            const deleted = store.deleteProvider(providerId);
            if (!deleted) return sendError(res, 'openai', new RelayError('Provider not found.', { status: 404 }));
            return sendJson(res, 200, { ok: true });
          }
        }

        if (method === 'POST' && pathname === '/api/circuits/reset') {
          const body = await readJsonBody(req, settings.maxBodyBytes);
          const targetKey =
            body?.providerId && body?.model ? `${body.providerId}::${body.model}` : null;
          activeRouter.breaker.reset(targetKey);
          return sendJson(res, 200, { ok: true, resetKey: targetKey || 'all' });
        }

        if (method === 'GET' && pathname === '/api/keys') {
          return sendJson(res, 200, { keys: store.listGatewayKeys() });
        }

        if (method === 'POST' && pathname === '/api/keys') {
          const body = await readJsonBody(req, settings.maxBodyBytes);
          const created = store.createGatewayKey(body?.label || 'Local Client');
          return sendJson(res, 201, { key: created });
        }

        const keyMatch = pathname.match(/^\/api\/keys\/([a-zA-Z0-9_-]+)$/);
        if (keyMatch && method === 'DELETE') {
          const ok = store.revokeGatewayKey(keyMatch[1]);
          if (!ok) return sendError(res, 'openai', new RelayError('Key not found.', { status: 404 }));
          return sendJson(res, 200, { ok: true });
        }

        if (method === 'GET' && pathname === '/api/settings') {
          return sendJson(res, 200, { settings: store.getSettings() });
        }

        if (method === 'PATCH' && pathname === '/api/settings') {
          const body = await readJsonBody(req, settings.maxBodyBytes);
          const updated = store.updateSettings(body);
          return sendJson(res, 200, { settings: updated });
        }

        if (method === 'GET' && pathname === '/api/logs') {
          const limit = Number(parsedUrl.searchParams.get('limit') || 50);
          const statusFilter = parsedUrl.searchParams.get('status');
          return sendJson(res, 200, { logs: store.listRequestLogs({ limit, statusFilter }) });
        }

        if (method === 'GET' && pathname === '/api/metrics') {
          return sendJson(res, 200, {
            summary: store.getSummaryMetrics(),
            circuits: activeRouter.breaker.snapshot(),
          });
        }

        if (method === 'POST' && pathname === '/api/playground') {
          const body = await readJsonBody(req, settings.maxBodyBytes);
          const canonicalReq = parseOpenAIRequest({
            model: body?.model || 'auto',
            messages: [
              ...(body?.system ? [{ role: 'system', content: String(body.system) }] : []),
              { role: 'user', content: String(body?.prompt || 'Hello from RelayWeave dashboard!') },
            ],
            stream: false,
          });
          canonicalReq.rawMeta = { protocol: 'dashboard' };
          const result = await activeRouter.route(canonicalReq);
          return sendJson(res, 200, formatOpenAIResponse(result));
        }

        return sendError(res, 'openai', new RelayError(`Unknown API endpoint: ${pathname}`, { status: 404 }));
      }

      /* ---------- Static Dashboard Assets ---------- */
      if (method === 'GET') {
        const assetName = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
        const asset = loadStaticFile(assetName);
        if (asset) {
          res.writeHead(200, {
            'content-type': asset.mime,
            'content-length': asset.content.length,
            'cache-control': assetName === 'index.html' ? 'no-cache' : 'public, max-age=300',
          });
          return res.end(asset.content);
        }
      }

      return sendError(res, protocol, new RelayError(`Not found: ${pathname}`, { status: 404, code: 'not_found' }));
    } catch (err) {
      return sendError(res, protocol, err);
    }
  });

  server.relayRouter = activeRouter;
  return server;
}
