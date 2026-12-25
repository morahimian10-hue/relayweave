import { generateId } from '../crypto.js';
import { extractTextContent, normalizeMessages, normalizeUsage } from '../ir.js';
import { fetchWithTimeout, parseSseStream, promptTextOf, throwUpstreamError } from './shared.js';

/**
 * Parses an inbound OpenAI `/v1/chat/completions` JSON payload into CanonicalRequest.
 */
export function parseOpenAIRequest(body) {
  const model = typeof body?.model === 'string' && body.model.trim() ? body.model.trim() : 'auto';
  const messages = normalizeMessages(body?.messages);
  return {
    model,
    messages,
    temperature: Number.isFinite(body?.temperature) ? body.temperature : undefined,
    topP: Number.isFinite(body?.top_p) ? body.top_p : undefined,
    maxTokens: Number.isFinite(body?.max_tokens) ? body.max_tokens : undefined,
    stop: Array.isArray(body?.stop) ? body.stop : typeof body?.stop === 'string' ? [body.stop] : undefined,
    stream: Boolean(body?.stream),
    rawMeta: { protocol: 'openai' },
  };
}

/**
 * Formats a CanonicalResponse as an OpenAI `/v1/chat/completions` response object.
 */
export function formatOpenAIResponse(canonical) {
  return {
    id: canonical.id || generateId('chatcmpl'),
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: canonical.model,
    choices: [
      {
        index: 0,
        message: { role: 'assistant', content: canonical.content },
        finish_reason: canonical.finishReason || 'stop',
      },
    ],
    usage: {
      prompt_tokens: canonical.usage.inputTokens,
      completion_tokens: canonical.usage.outputTokens,
      total_tokens: canonical.usage.totalTokens,
    },
    relayweave: {
      provider: canonical.provider,
      ...(canonical.meta || {}),
    },
  };
}

/**
 * Formats a single OpenAI SSE chat.completion.chunk frame.
 */
export function formatOpenAIStreamChunk({ id, model, delta, finishReason = null, role = null }) {
  const chunk = {
    id,
    object: 'chat.completion.chunk',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [
      {
        index: 0,
        delta: role ? { role, content: delta } : delta !== undefined ? { content: delta } : {},
        finish_reason: finishReason,
      },
    ],
  };
  return `data: ${JSON.stringify(chunk)}\n\n`;
}

/**
 * Builds the upstream HTTP request options for any OpenAI-compatible provider.
 */
function buildUpstreamBody(request, model, stream) {
  const payload = {
    model,
    messages: request.messages.map((m) => ({ role: m.role, content: m.content })),
    stream,
  };
  if (request.temperature !== undefined) payload.temperature = request.temperature;
  if (request.topP !== undefined) payload.top_p = request.topP;
  if (request.maxTokens !== undefined) payload.max_tokens = request.maxTokens;
  if (request.stop?.length) payload.stop = request.stop;
  return payload;
}

function buildHeaders(provider) {
  const headers = {
    'content-type': 'application/json',
    ...(provider.headers || {}),
  };
  if (provider.apiKey) {
    headers.authorization = `Bearer ${provider.apiKey}`;
  }
  return headers;
}

/**
 * Invokes an OpenAI-compatible upstream `/chat/completions` endpoint.
 */
export async function callOpenAI(provider, model, request) {
  const url = `${provider.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const res = await fetchWithTimeout(
    url,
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
  const choice = data?.choices?.[0];
  const content = extractTextContent(choice?.message?.content ?? '');
  const usage = normalizeUsage(
    {
      inputTokens: data?.usage?.prompt_tokens,
      outputTokens: data?.usage?.completion_tokens,
      totalTokens: data?.usage?.total_tokens,
    },
    promptTextOf(request.messages),
    content,
  );
  return {
    id: data?.id || generateId('chatcmpl'),
    model: data?.model || model,
    provider: provider.name,
    content,
    finishReason: choice?.finish_reason || 'stop',
    usage,
  };
}

/**
 * Opens a streaming OpenAI-compatible call and yields text deltas + final usage.
 */
export async function openOpenAIStream(provider, model, request) {
  const url = `${provider.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const res = await fetchWithTimeout(
    url,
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
    let finishReason = 'stop';
    let usage = null;

    for await (const evt of parseSseStream(res.body)) {
      if (evt.data === '[DONE]') break;
      let parsed;
      try {
        parsed = JSON.parse(evt.data);
      } catch {
        continue;
      }
      const choice = parsed?.choices?.[0];
      const delta = choice?.delta?.content;
      if (typeof delta === 'string' && delta.length > 0) {
        output += delta;
        yield { type: 'delta', text: delta };
      }
      if (choice?.finish_reason) {
        finishReason = choice.finish_reason;
      }
      if (parsed?.usage) {
        usage = {
          inputTokens: parsed.usage.prompt_tokens,
          outputTokens: parsed.usage.completion_tokens,
          totalTokens: parsed.usage.total_tokens,
        };
      }
    }

    yield {
      type: 'done',
      finishReason,
      usage: normalizeUsage(usage, promptText, output),
      content: output,
    };
  }

  return stream();
}
