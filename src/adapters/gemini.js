import { generateId } from '../crypto.js';
import { normalizeUsage, splitSystemMessages } from '../ir.js';
import { fetchWithTimeout, parseSseStream, promptTextOf, throwUpstreamError } from './shared.js';

function buildUpstreamBody(request) {
  const { system, messages } = splitSystemMessages(request.messages);
  const merged = [];
  for (const m of messages) {
    const role = m.role === 'assistant' ? 'model' : 'user';
    const text = m.content || '';
    if (merged.length > 0 && merged[merged.length - 1].role === role) {
      merged[merged.length - 1].parts[0].text += `\n\n${text}`;
    } else {
      merged.push({ role, parts: [{ text }] });
    }
  }
  if (merged.length === 0) {
    merged.push({ role: 'user', parts: [{ text: system || 'Hello' }] });
  }
  const body = {
    contents: merged,
    generationConfig: {},
  };
  if (system) {
    body.systemInstruction = { parts: [{ text: system }] };
  }
  if (request.temperature !== undefined) body.generationConfig.temperature = request.temperature;
  if (request.topP !== undefined) body.generationConfig.topP = request.topP;
  if (request.maxTokens !== undefined) body.generationConfig.maxOutputTokens = request.maxTokens;
  if (request.stop?.length) body.generationConfig.stopSequences = request.stop;
  return body;
}

function buildHeaders(provider) {
  const headers = {
    'content-type': 'application/json',
    ...(provider.headers || {}),
  };
  if (provider.apiKey) {
    headers['x-goog-api-key'] = provider.apiKey;
  }
  return headers;
}

function extractGeminiText(data) {
  const parts = data?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return '';
  return parts.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('');
}

function mapGeminiFinish(reason) {
  if (reason === 'MAX_TOKENS') return 'length';
  return 'stop';
}

/**
 * Invokes Google Gemini `generateContent` REST API.
 */
export async function callGemini(provider, model, request) {
  const base = provider.baseUrl.replace(/\/+$/, '');
  const url = `${base}/models/${encodeURIComponent(model)}:generateContent`;
  const res = await fetchWithTimeout(
    url,
    {
      method: 'POST',
      headers: buildHeaders(provider),
      body: JSON.stringify(buildUpstreamBody(request)),
    },
    provider.timeoutMs,
    provider.name,
  );
  if (!res.ok) await throwUpstreamError(res, provider.name);

  const data = await res.json();
  const content = extractGeminiText(data);
  const finishReason = mapGeminiFinish(data?.candidates?.[0]?.finishReason);
  const usage = normalizeUsage(
    {
      inputTokens: data?.usageMetadata?.promptTokenCount,
      outputTokens: data?.usageMetadata?.candidatesTokenCount,
      totalTokens: data?.usageMetadata?.totalTokenCount,
    },
    promptTextOf(request.messages),
    content,
  );
  return {
    id: generateId('gem'),
    model,
    provider: provider.name,
    content,
    finishReason,
    usage,
  };
}

/**
 * Opens a streaming Google Gemini `streamGenerateContent?alt=sse` call.
 */
export async function openGeminiStream(provider, model, request) {
  const base = provider.baseUrl.replace(/\/+$/, '');
  const url = `${base}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`;
  const res = await fetchWithTimeout(
    url,
    {
      method: 'POST',
      headers: buildHeaders(provider),
      body: JSON.stringify(buildUpstreamBody(request)),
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
      let parsed;
      try {
        parsed = JSON.parse(evt.data);
      } catch {
        continue;
      }
      const chunk = extractGeminiText(parsed);
      if (chunk) {
        output += chunk;
        yield { type: 'delta', text: chunk };
      }
      const rawFinish = parsed?.candidates?.[0]?.finishReason;
      if (rawFinish) finishReason = mapGeminiFinish(rawFinish);
      if (parsed?.usageMetadata) {
        usage = {
          inputTokens: parsed.usageMetadata.promptTokenCount,
          outputTokens: parsed.usageMetadata.candidatesTokenCount,
          totalTokens: parsed.usageMetadata.totalTokenCount,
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
