/**
 * Canonical Internal Representation (IR) shared across all protocol adapters.
 *
 * CanonicalRequest:
 *   {
 *     model: string,
 *     messages: Array<{ role: 'system' | 'user' | 'assistant' | 'tool', content: string }>,
 *     temperature?: number,
 *     topP?: number,
 *     maxTokens?: number,
 *     stop?: string[],
 *     stream: boolean,
 *     fusion?: boolean,
 *     rawMeta?: { protocol: 'openai' | 'anthropic' | 'ollama' | 'dashboard' }
 *   }
 *
 * CanonicalResponse:
 *   {
 *     id: string,
 *     model: string,
 *     provider: string,
 *     content: string,
 *     finishReason: 'stop' | 'length' | 'error' | 'tool_calls',
 *     usage: { inputTokens: number, outputTokens: number, totalTokens: number }
 *   }
 */

export class RelayError extends Error {
  constructor(message, { status = 500, code = 'relay_error', retryable = false, retryAfterMs = 0, provider = null } = {}) {
    super(message);
    this.name = 'RelayError';
    this.status = status;
    this.code = code;
    this.retryable = retryable;
    this.retryAfterMs = retryAfterMs;
    this.provider = provider;
  }
}

/**
 * Flattens string or multi-part content arrays (OpenAI / Anthropic blocks) into plain text.
 */
export function extractTextContent(content) {
  if (typeof content === 'string') {
    return content;
  }
  if (Array.isArray(content)) {
    const parts = [];
    for (const block of content) {
      if (typeof block === 'string') {
        parts.push(block);
      } else if (block && typeof block === 'object') {
        if (typeof block.text === 'string') {
          parts.push(block.text);
        } else if (block.type === 'input_text' && typeof block.content === 'string') {
          parts.push(block.content);
        }
      }
    }
    return parts.join('\n');
  }
  if (content == null) {
    return '';
  }
  return String(content);
}

/**
 * Parses an HTTP Retry-After header (seconds or HTTP-date) into milliseconds, capped at 5 minutes.
 */
export function parseRetryAfterMs(headerValue) {
  if (!headerValue) {
    return 0;
  }
  const trimmed = String(headerValue).trim();
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    return Math.min(Math.round(Number(trimmed) * 1000), 300_000);
  }
  const dateMs = Date.parse(trimmed);
  if (!Number.isNaN(dateMs)) {
    return Math.max(0, Math.min(dateMs - Date.now(), 300_000));
  }
  return 0;
}

/**
 * Validates and normalizes an incoming canonical message list.
 */
export function normalizeMessages(messages, systemText = '') {
  const out = [];
  if (systemText && typeof systemText === 'string' && systemText.trim() !== '') {
    out.push({ role: 'system', content: systemText });
  }
  if (!Array.isArray(messages)) {
    throw new RelayError('`messages` must be a non-empty array.', {
      status: 400,
      code: 'invalid_request',
    });
  }
  for (const msg of messages) {
    if (!msg || typeof msg !== 'object') {
      continue;
    }
    const role = ['system', 'user', 'assistant', 'tool'].includes(msg.role) ? msg.role : 'user';
    const content = extractTextContent(msg.content);
    out.push({ role, content });
  }
  if (out.length === 0) {
    throw new RelayError('At least one message is required.', {
      status: 400,
      code: 'invalid_request',
    });
  }
  return out;
}

/**
 * Splits a CanonicalRequest into system prompt string and non-system messages.
 */
export function splitSystemMessages(messages) {
  const systemParts = [];
  const rest = [];
  for (const msg of messages) {
    if (msg.role === 'system') {
      if (msg.content) systemParts.push(msg.content);
    } else {
      rest.push(msg);
    }
  }
  return {
    system: systemParts.join('\n\n'),
    messages: rest,
  };
}

/**
 * Estimates tokens conservatively (~4 chars per token) when upstream omits usage metadata.
 */
export function estimateTokens(text) {
  if (!text) return 0;
  return Math.max(1, Math.ceil(String(text).length / 4));
}

/**
 * Builds an accurate or estimated usage object.
 */
export function normalizeUsage(raw, promptText = '', outputText = '') {
  const inputTokens = Number.isFinite(raw?.inputTokens)
    ? raw.inputTokens
    : estimateTokens(promptText);
  const outputTokens = Number.isFinite(raw?.outputTokens)
    ? raw.outputTokens
    : estimateTokens(outputText);
  const totalTokens = Number.isFinite(raw?.totalTokens)
    ? raw.totalTokens
    : inputTokens + outputTokens;
  return { inputTokens, outputTokens, totalTokens };
}

/**
 * Classifies an HTTP status code from an upstream provider for retry/circuit-breaker decisions.
 */
export function isRetryableStatus(status) {
  return status === 408 || status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}
