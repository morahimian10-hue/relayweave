/**
 * Canonical Internal Representation (IR) shared across all protocol adapters.
 *
 * CanonicalRequest:
 *   {
 *     model: string,
 *     messages: Array<{
 *       role: 'system' | 'user' | 'assistant' | 'tool',
 *       content: string,
 *       toolCalls?: Array<{ id: string, name: string, arguments: object }>,
 *       toolCallId?: string,
 *       name?: string,
 *       isError?: boolean,
 *     }>,
 *     tools?: Array<{ name: string, description: string, parameters: object }>,
 *     toolChoice?: 'auto' | 'none' | 'required' | { type: 'tool', name: string },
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
 *     toolCalls?: Array<{ id: string, name: string, arguments: object }>,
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
 * Safely parses JSON tool arguments into an object (returning {} when empty/invalid).
 */
export function parseToolArguments(raw) {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw;
  }
  if (typeof raw === 'string' && raw.trim() !== '') {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
  return {};
}

/**
 * Validates and normalizes an incoming canonical message list, preserving
 * optional tool call metadata (`toolCalls`, `toolCallId`, `name`, `isError`).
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
    const normalized = { role, content };
    if (Array.isArray(msg.toolCalls) && msg.toolCalls.length > 0) {
      normalized.toolCalls = msg.toolCalls.map((tc, idx) => ({
        id: String(tc.id || `call_${idx + 1}`),
        name: String(tc.name || ''),
        arguments: parseToolArguments(tc.arguments),
      }));
    }
    if (msg.toolCallId) normalized.toolCallId = String(msg.toolCallId);
    if (msg.name) normalized.name = String(msg.name);
    if (msg.isError === true) normalized.isError = true;
    out.push(normalized);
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
 * Normalizes tool definitions from OpenAI, Anthropic, or canonical format.
 */
export function normalizeTools(rawTools) {
  if (!Array.isArray(rawTools) || rawTools.length === 0) return undefined;
  const tools = [];
  for (const item of rawTools) {
    if (!item || typeof item !== 'object') continue;
    if (item.type === 'function' && item.function && typeof item.function === 'object') {
      if (!item.function.name) continue;
      tools.push({
        name: String(item.function.name),
        description: String(item.function.description || ''),
        parameters:
          item.function.parameters && typeof item.function.parameters === 'object'
            ? item.function.parameters
            : { type: 'object', properties: {} },
      });
    } else if (item.name) {
      tools.push({
        name: String(item.name),
        description: String(item.description || ''),
        parameters:
          item.input_schema && typeof item.input_schema === 'object'
            ? item.input_schema
            : item.parameters && typeof item.parameters === 'object'
              ? item.parameters
              : { type: 'object', properties: {} },
      });
    }
  }
  return tools.length > 0 ? tools : undefined;
}

/**
 * Normalizes `tool_choice` across OpenAI and Anthropic request styles.
 */
export function normalizeToolChoice(raw) {
  if (!raw) return undefined;
  if (typeof raw === 'string') {
    if (raw === 'auto' || raw === 'none' || raw === 'required') return raw;
    if (raw === 'any') return 'required';
    return undefined;
  }
  if (typeof raw === 'object') {
    if (raw.type === 'auto') return 'auto';
    if (raw.type === 'none') return 'none';
    if (raw.type === 'any' || raw.type === 'required') return 'required';
    if (raw.type === 'tool' && raw.name) return { type: 'tool', name: String(raw.name) };
    if (raw.type === 'function' && raw.function?.name) {
      return { type: 'tool', name: String(raw.function.name) };
    }
  }
  return undefined;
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
