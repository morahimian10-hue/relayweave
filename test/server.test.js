import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { createRelayServer } from '../src/server.js';
import { RelayStore } from '../src/storage.js';

function listen(server) {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve(`http://127.0.0.1:${server.address().port}`);
    });
  });
}

function closeServer(server) {
  return new Promise((resolve) => server.close(resolve));
}

describe('RelayWeave HTTP integration tests', () => {
  it('routes OpenAI, Anthropic, Ollama, SSE streaming, failover, auth, and metrics end-to-end', async () => {
    // 1. Real upstream mock HTTP server (OpenAI + Gemini + Anthropic shapes)
    const upstream = createServer(async (req, res) => {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};

      if (req.url === '/fail/chat/completions') {
        res.writeHead(429, { 'content-type': 'application/json', 'retry-after': '2' });
        return res.end(JSON.stringify({ error: { message: 'rate limit hit' } }));
      }
      if (req.url === '/ok/chat/completions') {
        if (body.stream) {
          res.writeHead(200, { 'content-type': 'text/event-stream' });
          res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'Hello ' } }] })}\n\n`);
          res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'Stream!' }, finish_reason: 'stop' }] })}\n\n`);
          res.end('data: [DONE]\n\n');
          return;
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(
          JSON.stringify({
            id: 'up_1',
            model: body.model,
            choices: [{ message: { role: 'assistant', content: 'Upstream OK' }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 9, completion_tokens: 3, total_tokens: 12 },
          }),
        );
      }
      if (req.url?.startsWith('/gemini/models/') && req.url?.endsWith(':generateContent')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: 'Gemini OK' }] }, finishReason: 'STOP' }],
            usageMetadata: { promptTokenCount: 6, candidatesTokenCount: 2, totalTokenCount: 8 },
          }),
        );
      }
      res.writeHead(404);
      res.end();
    });

    const upstreamUrl = await listen(upstream);
    const dir = mkdtempSync(join(tmpdir(), 'rw-srv-'));
    const store = new RelayStore(dir);
    const server = createRelayServer(store);
    const baseUrl = await listen(server);

    try {
      // Security headers + health
      const healthRes = await fetch(`${baseUrl}/health`);
      assert.equal(healthRes.status, 200);
      assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff');
      assert.ok(healthRes.headers.get('content-security-policy'));

      // Dashboard HTML served offline
      const htmlRes = await fetch(`${baseUrl}/`);
      assert.equal(htmlRes.status, 200);
      assert.match(await htmlRes.text(), /RelayWeave/);

      // Configure failing upstream + healthy OpenAI upstream + Gemini upstream
      store.createProvider({
        id: 'up-fail',
        name: 'Flaky Upstream',
        adapter: 'openai-compatible',
        baseUrl: `${upstreamUrl}/fail`,
        models: ['test-model'],
        priority: 1,
      });
      store.createProvider({
        id: 'up-ok',
        name: 'Primary Upstream',
        adapter: 'openai-compatible',
        baseUrl: `${upstreamUrl}/ok`,
        models: ['test-model'],
        priority: 5,
      });
      store.createProvider({
        id: 'up-gem',
        name: 'Gemini Upstream',
        adapter: 'gemini',
        baseUrl: `${upstreamUrl}/gemini`,
        apiKey: 'gem-secret-key',
        models: ['gemini-2.0-flash'],
        priority: 20,
      });

      // OpenAI non-streaming with transparent 429 failover
      const oaiRes = await fetch(`${baseUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: 'auto:fallback', messages: [{ role: 'user', content: 'hi' }] }),
      });
      assert.equal(oaiRes.status, 200);
      const oaiJson = await oaiRes.json();
      assert.equal(oaiJson.choices[0].message.content, 'Upstream OK');
      assert.equal(oaiJson.relayweave.failover, true);

      // OpenAI SSE streaming
      const streamRes = await fetch(`${baseUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model: 'up-ok/test-model',
          stream: true,
          messages: [{ role: 'user', content: 'stream me' }],
        }),
      });
      assert.equal(streamRes.status, 200);
      const streamText = await streamRes.text();
      assert.match(streamText, /Hello /);
      assert.match(streamText, /Stream!/);
      assert.match(streamText, /\[DONE\]/);

      // Anthropic /v1/messages translated to Gemini upstream!
      const anthRes = await fetch(`${baseUrl}/v1/messages`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model: 'up-gem/gemini-2.0-flash',
          max_tokens: 64,
          messages: [{ role: 'user', content: 'say hi' }],
        }),
      });
      assert.equal(anthRes.status, 200);
      const anthJson = await anthRes.json();
      assert.equal(anthJson.type, 'message');
      assert.equal(anthJson.content[0].text, 'Gemini OK');

      // Ollama /api/chat shim
      const ollRes = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model: 'up-ok/test-model',
          stream: false,
          messages: [{ role: 'user', content: 'ping' }],
        }),
      });
      assert.equal(ollRes.status, 200);
      const ollJson = await ollRes.json();
      assert.equal(ollJson.message.content, 'Upstream OK');

      // Enforce auth when enabled
      store.updateSettings({ requireAuth: true });
      const unauth = await fetch(`${baseUrl}/v1/models`);
      assert.equal(unauth.status, 401);
      const key = store.createGatewayKey('Test Client');
      const authd = await fetch(`${baseUrl}/v1/models`, {
        headers: { authorization: `Bearer ${key.apiKey}` },
      });
      assert.equal(authd.status, 200);

      // Prometheus metrics
      const prom = await (await fetch(`${baseUrl}/metrics`)).text();
      assert.match(prom, /relayweave_requests_total\{status="ok"\}/);
      assert.match(prom, /relayweave_circuit_open/);

      // Invalid JSON returns 400
      const bad = await fetch(`${baseUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${key.apiKey}` },
        body: '{not-json',
      });
      assert.equal(bad.status, 400);

      // Strict CSRF origin check rejects spoofed host suffix/prefix
      const csrf = await fetch(`${baseUrl}/api/circuits/reset`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://evil-127.0.0.1',
        },
        body: '{}',
      });
      assert.equal(csrf.status, 403);

      // Single-route circuit breaker reset works cleanly
      const resetRes = await fetch(`${baseUrl}/api/circuits/reset`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ providerId: 'up-fail', model: 'test-model' }),
      });
      assert.equal(resetRes.status, 200);
      assert.equal((await resetRes.json()).resetKey, 'up-fail::test-model');

      // Consecutive same-role turns translate cleanly to Gemini upstream
      const mergedRes = await fetch(`${baseUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${key.apiKey}` },
        body: JSON.stringify({
          model: 'up-gem/gemini-2.0-flash',
          messages: [
            { role: 'user', content: 'part one' },
            { role: 'user', content: 'part two' },
          ],
        }),
      });
      assert.equal(mergedRes.status, 200);
      assert.equal((await mergedRes.json()).choices[0].message.content, 'Gemini OK');

      // Static path traversal is blocked
      const trav = await fetch(`${baseUrl}/..%2fpackage.json`);
      assert.equal(trav.status, 404);

      // End-to-end tool-calling loop against mock provider (Turn 1 -> tool_calls, Turn 2 -> final text)
      store.createProvider({
        id: 'up-tools-mock',
        name: 'Tools Mock',
        adapter: 'mock',
        models: ['mock-tools'],
        priority: 1,
        mockBehavior: 'ok-fast',
      });
      const toolsSpec = [
        {
          type: 'function',
          function: {
            name: 'get_weather',
            description: 'Get weather',
            parameters: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] },
          },
        },
      ];
      const t1 = await fetch(`${baseUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${key.apiKey}` },
        body: JSON.stringify({
          model: 'up-tools-mock/mock-tools',
          tools: toolsSpec,
          messages: [{ role: 'user', content: 'Weather in Tehran?' }],
        }),
      });
      assert.equal(t1.status, 200);
      const t1Json = await t1.json();
      assert.equal(t1Json.choices[0].finish_reason, 'tool_calls');
      assert.equal(t1Json.choices[0].message.tool_calls[0].function.name, 'get_weather');

      const t2 = await fetch(`${baseUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${key.apiKey}` },
        body: JSON.stringify({
          model: 'up-tools-mock/mock-tools',
          tools: toolsSpec,
          messages: [
            { role: 'user', content: 'Weather in Tehran?' },
            t1Json.choices[0].message,
            { role: 'tool', tool_call_id: t1Json.choices[0].message.tool_calls[0].id, content: '{"tempC":21}' },
          ],
        }),
      });
      assert.equal(t2.status, 200);
      assert.equal((await t2.json()).choices[0].finish_reason, 'stop');
    } finally {
      await closeServer(server);
      await closeServer(upstream);
      store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
