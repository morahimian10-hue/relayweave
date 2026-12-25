import { generateId } from '../crypto.js';
import { extractTextContent, normalizeMessages, normalizeUsage, splitSystemMessages } from '../ir.js';
import { fetchWithTimeout, parseSseStream, promptTextOf, throwUpstreamError } from './shared.js';

/**
 * Parses an inbound Anthropic `/v1/messages` request into CanonicalRequest.
 */
export function parseAnthropicRequest(body) {
  const model = typeof body?.model === 'string' && body.model.trim() ? body.model.trim() : 'auto';
  const systemText = extractTextContent(body?.system ?? '');
  const messages = normalizeMessages(body?.messages, systemText);
  return {
    model,
    messages,
    temperature: Number.isFinite(body?.temperature) ? body.temperature : undefined,
    topP: Number.isFinite(body?.top_p) ? body.top_p : undefined,
    maxTokens: Number.isFinite(body?.max_tokens) ? body.max_tokens : 1024,
    stop: Array.isArray(body?.stop_sequences) ? body.stop_sequences : undefined,
    stream: Boolean(body?.stream),
    rawMeta: { protocol: 'anthropic' },
  };
}

function mapFinishReasonToAnthropic(reason) {
  if (reason === 'length') return 'max_tokens';
  if (reason === 'tool_calls') return 'tool_use';
  return 'end_turn';
}

function mapStopReasonFromAnthropic(reason) {
  if (reason === 'max_tokens') return 'length';
  if (reason === 'tool_use') return 'tool_calls';
  return 'stop';
}

/**
 * Formats a CanonicalResponse as an Anthropic Messages API response.
 */
export function formatAnthropicResponse(canonical) {
  return {
    id: canonical.id?.startsWith('msg_') ? canonical.id : generateId('msg'),
    type: 'message',
    role: 'assistant',
    model: canonical.model,
    content: [{ type: 'text', text: canonical.content }],
    stop_reason: mapFinishReasonToAnthropic(canonical.finishReason),
    stop_sequence: null,
    usage: {
      input_tokens: canonical.usage.inputTokens,
      output_tokens: canonical.usage.outputTokens,
    },
  };
}

/**
 * Encodes an SSE event in Anthropic Messages streaming format.
 */
export function formatAnthropicSseEvent(eventName, payload) {
  return `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
}

function buildHeaders(provider) {
  const headers = {
    'content-type': 'application/json',
    'anthropic-version': '2023-06-01',
    ...(provider.headers || {}),
  };
  if (provider.apiKey) {
    headers['x-api-key'] = provider.apiKey;
  }
  return headers;
}

function buildUpstreamBody(request, model, stream) {
  const { system, messages } = splitSystemMessages(request.messages);
  // Coalesce consecutive same-role turns so strict Anthropic role-alternation checks pass.
  const merged = [];
  for (const m of messages) {
    const role = m.role === 'assistant' ? 'assistant' : 'user';
    const text = m.content || '';
    if (merged.length > 0 && merged[merged.length - 1].role === role) {
      merged[merged.length - 1].content += `\n\n${text}`;
    } else {
      merged.push({ role, content: text });
    }
  }
  if (merged.length === 0) {
    merged.push({ role: 'user', content: system || 'Hello' });
  }
  const payload = {
    model,
    max_tokens: request.maxTokens ?? 1024,
    messages: merged,
    stream,
  };
  if (system) payload.system = system;
  if (request.temperature !== undefined) payload.temperature = request.temperature;
  if (request.topP !== undefined) payload.top_p = request.topP;
  if (request.stop?.length) payload.stop_sequences = request.stop;
  return payload;
}

/**
 * Invokes an upstream Anthropic `/v1/messages` endpoint.
 */
export async function callAnthropic(provider, model, request) {
  const base = provider.baseUrl.replace(/\/+$/, '').replace(/\/v1$/, '');
  const res = await fetchWithTimeout(
    `${base}/v1/messages`,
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
  const content = extractTextContent(data?.content ?? []);
  const usage = normalizeUsage(
    {
      inputTokens: data?.usage?.input_tokens,
      outputTokens: data?.usage?.output_tokens,
    },
    promptTextOf(request.messages),
    content,
  );
  return {
    id: data?.id || generateId('msg'),
    model: data?.model || model,
    provider: provider.name,
    content,
    finishReason: mapStopReasonFromAnthropic(data?.stop_reason),
    usage,
  };
}

/**
 * Opens a streaming Anthropic `/v1/messages` call.
 */
export async function openAnthropicStream(provider, model, request) {
  const base = provider.baseUrl.replace(/\/+$/, '').replace(/\/v1$/, '');
  const res = await fetchWithTimeout(
    `${base}/v1/messages`,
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
    let inputTokens;
    let outputTokens;

    for await (const evt of parseSseStream(res.body)) {
      let parsed;
      try {
        parsed = JSON.parse(evt.data);
      } catch {
        continue;
      }
      if (evt.event === 'message_start' && parsed?.message?.usage?.input_tokens != null) {
        inputTokens = parsed.message.usage.input_tokens;
      } else if (evt.event === 'content_block_delta' && parsed?.delta?.type === 'text_delta') {
        const text = parsed.delta.text || '';
        if (text) {
          output += text;
          yield { type: 'delta', text };
        }
      } else if (evt.event === 'message_delta') {
        if (parsed?.delta?.stop_reason) {
          finishReason = mapStopReasonFromAnthropic(parsed.delta.stop_reason);
        }
        if (parsed?.usage?.output_tokens != null) {
          outputTokens = parsed.usage.output_tokens;
        }
      } else if (evt.event === 'message_stop') {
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
