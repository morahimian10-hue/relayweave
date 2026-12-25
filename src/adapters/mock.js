import { generateId } from '../crypto.js';
import { RelayError, estimateTokens } from '../ir.js';
import { promptTextOf } from './shared.js';

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildMockText(provider, model, request) {
  const lastUser = [...request.messages].reverse().find((m) => m.role === 'user')?.content ?? '';
  const snippet = lastUser.trim().slice(0, 140) || 'hello';
  const behavior = provider.mockBehavior || 'ok';

  if (behavior === 'ok-smart') {
    return `[${provider.name} / ${model}] Synthesized response for "${snippet}". Key steps: (1) validate input boundaries, (2) keep routing policy explicit, and (3) observe latency and failure metrics.`;
  }
  return `[${provider.name} / ${model}] Echo response for "${snippet}".`;
}

async function applyMockBehavior(provider) {
  const behavior = provider.mockBehavior || 'ok';
  if (behavior === 'rate-limit') {
    throw new RelayError(`${provider.name} simulated HTTP 429 rate limit`, {
      status: 429,
      code: 'rate_limited',
      retryable: true,
      retryAfterMs: 5_000,
      provider: provider.name,
    });
  }
  if (behavior === 'error-500') {
    throw new RelayError(`${provider.name} simulated HTTP 500 upstream error`, {
      status: 500,
      code: 'upstream_http_500',
      retryable: true,
      provider: provider.name,
    });
  }
  if (behavior === 'slow') {
    await delay(120);
  } else if (behavior === 'ok-smart') {
    await delay(35);
  } else {
    await delay(10);
  }
}

function synthesizeMockToolCall(tool) {
  const props = tool?.parameters?.properties || {};
  const required = Array.isArray(tool?.parameters?.required)
    ? tool.parameters.required
    : Object.keys(props).slice(0, 2);
  const args = {};
  for (const key of required) {
    const schema = props[key] || {};
    if (schema.type === 'number' || schema.type === 'integer') args[key] = 1;
    else if (schema.type === 'boolean') args[key] = true;
    else args[key] = `sample_${key}`;
  }
  return {
    id: generateId('call'),
    name: tool.name,
    arguments: args,
  };
}

/**
 * Deterministic in-process mock adapter for testing failover, circuit breakers,
 * tool-calling loops, fusion, and offline dashboard exploration without API credits.
 */
export async function callMock(provider, model, request) {
  await applyMockBehavior(provider);
  const hasToolResult = (request.messages || []).some((m) => m.role === 'tool');
  const canCallTool =
    Array.isArray(request.tools) &&
    request.tools.length > 0 &&
    request.toolChoice !== 'none' &&
    !hasToolResult;

  if (canCallTool) {
    const chosen =
      request.toolChoice && typeof request.toolChoice === 'object'
        ? request.tools.find((t) => t.name === request.toolChoice.name) || request.tools[0]
        : request.tools[0];
    const toolCall = synthesizeMockToolCall(chosen);
    const inputTokens = estimateTokens(promptTextOf(request.messages));
    return {
      id: generateId('mock'),
      model,
      provider: provider.name,
      content: '',
      toolCalls: [toolCall],
      finishReason: 'tool_calls',
      usage: { inputTokens, outputTokens: 12, totalTokens: inputTokens + 12 },
    };
  }

  const content = buildMockText(provider, model, request);
  const inputTokens = estimateTokens(promptTextOf(request.messages));
  const outputTokens = estimateTokens(content);
  return {
    id: generateId('mock'),
    model,
    provider: provider.name,
    content,
    finishReason: 'stop',
    usage: {
      inputTokens,
      outputTokens,
      totalTokens: inputTokens + outputTokens,
    },
  };
}

/**
 * Streaming variant of the mock adapter yielding word-level deltas.
 */
export async function openMockStream(provider, model, request) {
  await applyMockBehavior(provider);
  const content = buildMockText(provider, model, request);
  const inputTokens = estimateTokens(promptTextOf(request.messages));
  const outputTokens = estimateTokens(content);

  async function* stream() {
    const words = content.split(/(\s+)/);
    for (const part of words) {
      if (part) {
        yield { type: 'delta', text: part };
        await delay(4);
      }
    }
    yield {
      type: 'done',
      finishReason: 'stop',
      content,
      usage: {
        inputTokens,
        outputTokens,
        totalTokens: inputTokens + outputTokens,
      },
    };
  }

  return stream();
}
