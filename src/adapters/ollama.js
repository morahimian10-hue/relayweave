import { generateId } from '../crypto.js';
import { normalizeMessages, normalizeTools, normalizeUsage, parseToolArguments } from '../ir.js';
import { fetchWithTimeout, parseNdjsonStream, promptTextOf, throwUpstreamError } from './shared.js';

/**
 * Parses an inbound Ollama `/api/chat` request into CanonicalRequest.
 */
export function parseOllamaRequest(body) {
  const model = typeof body?.model === 'string' && body.model.trim() ? body.model.trim() : 'auto';
  const messages = normalizeMessages(body?.messages);
  return {
    model,
    messages,
    tools: normalizeTools(body?.tools),
    temperature: Number.isFinite(body?.options?.temperature) ? body.options.temperature : undefined,
    topP: Number.isFinite(body?.options?.top_p) ? body.options.top_p : undefined,
    maxTokens: Number.isFinite(body?.options?.num_predict) ? body.options.num_predict : undefined,
    stream: body?.stream === true,
    rawMeta: { protocol: 'ollama' },
  };
}

/**
 * Formats a CanonicalResponse as an Ollama `/api/chat` response object.
 */
export function formatOllamaResponse(canonical) {
  const hasTools = Array.isArray(canonical.toolCalls) && canonical.toolCalls.length > 0;
  const message = {
    role: 'assistant',
    content: canonical.content,
  };
  if (hasTools) {
    message.tool_calls = canonical.toolCalls.map((tc) => ({
      function: { name: tc.name, arguments: tc.arguments ?? {} },
    }));
  }
  return {
    model: canonical.model,
    created_at: new Date().toISOString(),
    message,
    done: true,
    done_reason: canonical.finishReason === 'length' ? 'length' : 'stop',
    prompt_eval_count: canonical.usage.inputTokens,
    eval_count: canonical.usage.outputTokens,
  };
}

function buildHeaders(provider) {
  const headers = {
    'content-type': 'application/json',
    ...(provider.headers || {}),
  };
  if (provider.apiKey) headers.authorization = `Bearer ${provider.apiKey}`;
  return headers;
}

function buildUpstreamBody(request, model, stream) {
  const options = {};
  if (request.temperature !== undefined) options.temperature = request.temperature;
  if (request.topP !== undefined) options.top_p = request.topP;
  if (request.maxTokens !== undefined) options.num_predict = request.maxTokens;
  const payload = {
    model,
    messages: request.messages.map((m) => ({ role: m.role, content: m.content })),
    stream,
    ...(Object.keys(options).length ? { options } : {}),
  };
  if (Array.isArray(request.tools) && request.tools.length > 0) {
    payload.tools = request.tools.map((t) => ({
      type: 'function',
      function: {
        name: t.name,
        description: t.description || '',
        parameters: t.parameters || { type: 'object', properties: {} },
      },
    }));
  }
  return payload;
}

/**
 * Invokes an upstream Ollama `/api/chat` endpoint.
 */
export async function callOllama(provider, model, request) {
  const base = provider.baseUrl.replace(/\/+$/, '');
  const res = await fetchWithTimeout(
    `${base}/api/chat`,
    {
      method: 'POST',
      headers: buildHeaders(provider),
      body: JSON.stringify(buildUpstreamBody(request, model, false)),
    },
    provider.timeoutMs,
    provider.name,
  );
  if (!res.ok) await throwUpstreamError(res, provider.name);

  const data = await res.json();
  const content = data?.message?.content ?? '';
  const rawCalls = data?.message?.tool_calls;
  const toolCalls =
    Array.isArray(rawCalls) && rawCalls.length > 0
      ? rawCalls.map((tc, idx) => ({
          id: tc.id || generateId(`call_${idx + 1}`),
          name: tc.function?.name || '',
          arguments: parseToolArguments(tc.function?.arguments),
        }))
      : undefined;
  const usage = normalizeUsage(
    {
      inputTokens: data?.prompt_eval_count,
      outputTokens: data?.eval_count,
    },
    promptTextOf(request.messages),
    content,
  );
  return {
    id: generateId('oll'),
    model: data?.model || model,
    provider: provider.name,
    content,
    ...(toolCalls ? { toolCalls } : {}),
    finishReason: toolCalls ? 'tool_calls' : data?.done_reason === 'length' ? 'length' : 'stop',
    usage,
  };
}

/**
 * Opens a streaming Ollama `/api/chat` NDJSON stream.
 */
export async function openOllamaStream(provider, model, request) {
  const base = provider.baseUrl.replace(/\/+$/, '');
  const res = await fetchWithTimeout(
    `${base}/api/chat`,
    {
      method: 'POST',
      headers: buildHeaders(provider),
      body: JSON.stringify(buildUpstreamBody(request, model, true)),
    },
    provider.timeoutMs,
    provider.name,
  );
  if (!res.ok) await throwUpstreamError(res, provider.name);

  const promptText = promptTextOf(request.messages);

  async function* stream() {
    let output = '';
    let inputTokens;
    let outputTokens;
    let finishReason = 'stop';

    for await (const chunk of parseNdjsonStream(res.body)) {
      const piece = chunk?.message?.content;
      if (piece) {
        output += piece;
        yield { type: 'delta', text: piece };
      }
      if (chunk?.done) {
        if (chunk.prompt_eval_count != null) inputTokens = chunk.prompt_eval_count;
        if (chunk.eval_count != null) outputTokens = chunk.eval_count;
        finishReason = chunk.done_reason === 'length' ? 'length' : 'stop';
        break;
      }
    }

    yield {
      type: 'done',
      finishReason,
      usage: normalizeUsage({ inputTokens, outputTokens }, promptText, output),
      content: output,
    };
  }

  return stream();
}
