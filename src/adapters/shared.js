import { RelayError, isRetryableStatus, parseRetryAfterMs } from '../ir.js';

/**
 * Fetches an upstream endpoint with an explicit AbortController timeout and
 * maps network/timeout/HTTP errors to structured RelayError instances.
 */
export async function fetchWithTimeout(url, options, timeoutMs = 30_000, providerName = 'upstream') {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res;
  try {
    res = await fetch(url, { ...options, signal: controller.signal });
  } catch (err) {
    clearTimeout(timer);
    const isAbort = err?.name === 'AbortError';
    throw new RelayError(
      isAbort ? `${providerName} timed out after ${timeoutMs}ms` : `${providerName} network error: ${err?.message || err}`,
      {
        status: isAbort ? 504 : 502,
        code: isAbort ? 'upstream_timeout' : 'upstream_network_error',
        retryable: true,
        provider: providerName,
      },
    );
  }
  clearTimeout(timer);
  return res;
}

/**
 * Reads an error response safely and raises a structured RelayError.
 */
export async function throwUpstreamError(res, providerName) {
  let detail = '';
  try {
    const text = await res.text();
    try {
      const json = JSON.parse(text);
      detail = json?.error?.message || json?.message || text;
    } catch {
      detail = text;
    }
  } catch {
    detail = '';
  }
  const retryAfterMs = parseRetryAfterMs(res.headers.get('retry-after'));
  const message = `${providerName} returned HTTP ${res.status}${detail ? `: ${String(detail).slice(0, 220)}` : ''}`;
  throw new RelayError(message, {
    status: res.status,
    code: res.status === 429 ? 'rate_limited' : `upstream_http_${res.status}`,
    retryable: isRetryableStatus(res.status),
    retryAfterMs,
    provider: providerName,
  });
}

/**
 * Parses Server-Sent Events (SSE) from a Web ReadableStream, yielding `{ event, data }` objects.
 */
export async function* parseSseStream(body) {
  if (!body) return;
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let currentEvent = 'message';
  let dataLines = [];

  const flushEvent = () => {
    if (dataLines.length === 0) return null;
    const payload = { event: currentEvent, data: dataLines.join('\n') };
    currentEvent = 'message';
    dataLines = [];
    return payload;
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        if (line === '') {
          const evt = flushEvent();
          if (evt) yield evt;
          continue;
        }
        if (line.startsWith(':')) continue;
        const colonIdx = line.indexOf(':');
        const field = colonIdx === -1 ? line : line.slice(0, colonIdx);
        const val = colonIdx === -1 ? '' : line.slice(colonIdx + 1).replace(/^ /, '');
        if (field === 'event') currentEvent = val;
        else if (field === 'data') dataLines.push(val);
      }
    }
    const tail = flushEvent();
    if (tail) yield tail;
  } finally {
    reader.releaseLock();
  }
}

/**
 * Parses newline-delimited JSON streams (used by Ollama `/api/chat`).
 */
export async function* parseNdjsonStream(body) {
  if (!body) return;
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          yield JSON.parse(trimmed);
        } catch {
          // Ignore malformed keepalive lines
        }
      }
    }
    const tail = buffer.trim();
    if (tail) {
      try {
        yield JSON.parse(tail);
      } catch {
        // ignore trailing partial fragment
      }
    }
  } finally {
    reader.releaseLock();
  }
}

/**
 * Turns a prompt message array into a plain text summary for token estimation.
 */
export function promptTextOf(messages) {
  return (messages || []).map((m) => m.content || '').join('\n');
}
