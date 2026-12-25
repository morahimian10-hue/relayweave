import { generateId } from '../crypto.js';
import {
  extractTextContent,
  normalizeMessages,
  normalizeToolChoice,
  normalizeTools,
  normalizeUsage,
  parseToolArguments,
  splitSystemMessages,
} from '../ir.js';
import { fetchWithTimeout, parseSseStream, promptTextOf, throwUpstreamError } from './shared.js';

function mapAnthropicInboundMessages(rawMessages) {
  if (!Array.isArray(rawMessages)) return rawMessages;
  const expanded = [];
  for (const msg of rawMessages) {
    if (!msg || typeof msg !== 'object') continue;
    if (!Array.isArray(msg.content)) {
      expanded.push(msg);
      continue;
    }
    const textParts = [];
    const toolCalls = [];
    const toolResults = [];
    for (const block of msg.content) {
      if (!block || typeof block !== 'object') continue;
      if (block.type === 'text' && typeof block.text === 'string') {
        textParts.push(block.text);
      } else if (block.type === 'tool_use') {
        toolCalls.push({
          id: block.id || generateId('toolu'),
          name: block.name || '',
          arguments: parseToolArguments(block.input),
        });
      } else if (block.type === 'tool_result') {
        toolResults.push({
          role: 'tool',
          toolCallId: block.tool_use_id || 'call_1',
          content: extractTextContent(block.content ?? ''),
          isError: Boolean(block.is_error),
        });
      }
    }
    for (const tr of toolResults) expanded.push(tr);
    if (textParts.length > 0 || toolCalls.length > 0) {
      const next = { role: msg.role, content: textParts.join('\n') };
      if (toolCalls.length > 0) next.toolCalls = toolCalls;
      expanded.push(next);
    } else if (toolResults.length === 0) {
      expanded.push({ role: msg.role, content: '' });
    }
  }
  return expanded;
}

/**
 * Parses an inbound Anthropic `/v1/messages` request into CanonicalRequest.
 */
export function parseAnthropicRequest(body) {
  const model = typeof body?.model === 'string' && body.model.trim() ? body.model.trim() : 'auto';
  const systemText = extractTextContent(body?.system ?? '');
  const messages = normalizeMessages(mapAnthropicInboundMessages(body?.messages), systemText);
  return {
    model,
    messages,
    tools: normalizeTools(body?.tools),
    toolChoice: normalizeToolChoice(body?.tool_choice),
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
  const contentBlocks = [];
  if (canonical.content) {
    contentBlocks.push({ type: 'text', text: canonical.content });
  }
  const hasTools = Array.isArray(canonical.toolCalls) && canonical.toolCalls.length > 0;
  if (hasTools) {
    for (const tc of canonical.toolCalls) {
      contentBlocks.push({
        type: 'tool_use',
        id: tc.id,
        name: tc.name,
        input: tc.arguments ?? {},
      });
    }
  }
  if (contentBlocks.length === 0) {
    contentBlocks.push({ type: 'text', text: '' });
  }
  return {
    id: canonical.id?.startsWith('msg_') ? canonical.id : generateId('msg'),
    type: 'message',
    role: 'assistant',
    model: canonical.model,
    content: contentBlocks,
    stop_reason: hasTools ? 'tool_use' : mapFinishReasonToAnthropic(canonical.finishReason),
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
  // Coalesce consecutive same-role turns so strict Anthropic role-alternation checks pass,
  // while preserving `tool_use` and `tool_result` blocks cleanly.
  const merged = [];
  const pushBlocks = (role, blocks) => {
    if (merged.length > 0 && merged[merged.length - 1].role === role) {
      merged[merged.length - 1].content.push(...blocks);
    } else {
      merged.push({ role, content: [...blocks] });
    }
  };

  for (const m of messages) {
    if (m.role === 'tool') {
      pushBlocks('user', [
        {
          type: 'tool_result',
          tool_use_id: m.toolCallId || 'call_1',
          content: m.content || '',
          ...(m.isError ? { is_error: true } : {}),
        },
      ]);
      continue;
    }
    const role = m.role === 'assistant' ? 'assistant' : 'user';
    const blocks = [];
    if (m.content) blocks.push({ type: 'text', text: m.content });
    if (role === 'assistant' && Array.isArray(m.toolCalls)) {
      for (const tc of m.toolCalls) {
        blocks.push({
          type: 'tool_use',
          id: tc.id,
          name: tc.name,
          input: tc.arguments ?? {},
        });
      }
    }
    if (blocks.length > 0) pushBlocks(role, blocks);
  }
  if (merged.length === 0) {
    merged.push({ role: 'user', content: [{ type: 'text', text: system || 'Hello' }] });
  }
  const payload = {
    model,
    max_tokens: request.maxTokens ?? 1024,
    messages: merged,
    stream,
  };
  if (Array.isArray(request.tools) && request.tools.length > 0) {
    payload.tools = request.tools.map((t) => ({
      name: t.name,
      description: t.description || '',
      input_schema: t.parameters || { type: 'object', properties: {} },
    }));
  }
  if (request.toolChoice) {
    if (request.toolChoice === 'auto') payload.tool_choice = { type: 'auto' };
    else if (request.toolChoice === 'required') payload.tool_choice = { type: 'any' };
    else if (request.toolChoice === 'none') payload.tool_choice = { type: 'none' };
    else if (request.toolChoice?.type === 'tool') {
      payload.tool_choice = { type: 'tool', name: request.toolChoice.name };
    }
  }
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
  const blocks = Array.isArray(data?.content) ? data.content : [];
  const content = extractTextContent(blocks);
  const toolCalls = blocks
    .filter((b) => b && b.type === 'tool_use')
    .map((b, idx) => ({
      id: b.id || generateId(`toolu_${idx + 1}`),
      name: b.name || '',
      arguments: parseToolArguments(b.input),
    }));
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
    ...(toolCalls.length > 0 ? { toolCalls } : {}),
    finishReason:
      toolCalls.length > 0 ? 'tool_calls' : mapStopReasonFromAnthropic(data?.stop_reason),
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
