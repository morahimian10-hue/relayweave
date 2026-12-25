import { RelayError } from '../ir.js';
import { callAnthropic, openAnthropicStream } from './anthropic.js';
import { callGemini, openGeminiStream } from './gemini.js';
import { callMock, openMockStream } from './mock.js';
import { callOllama, openOllamaStream } from './ollama.js';
import { callOpenAI, openOpenAIStream } from './openai.js';

const ADAPTERS = {
  'openai-compatible': { call: callOpenAI, stream: openOpenAIStream },
  anthropic: { call: callAnthropic, stream: openAnthropicStream },
  gemini: { call: callGemini, stream: openGeminiStream },
  ollama: { call: callOllama, stream: openOllamaStream },
  mock: { call: callMock, stream: openMockStream },
};

/**
 * Dispatches a non-streaming CanonicalRequest to the appropriate provider adapter.
 */
export function invokeProvider(provider, model, request) {
  const entry = ADAPTERS[provider.adapter];
  if (!entry) {
    throw new RelayError(`Unsupported adapter type: ${provider.adapter}`, {
      status: 500,
      code: 'unsupported_adapter',
      retryable: false,
      provider: provider.name,
    });
  }
  return entry.call(provider, model, request);
}

/**
 * Opens a streaming CanonicalRequest against the appropriate provider adapter.
 */
export function openProviderStream(provider, model, request) {
  const entry = ADAPTERS[provider.adapter];
  if (!entry) {
    throw new RelayError(`Unsupported adapter type: ${provider.adapter}`, {
      status: 500,
      code: 'unsupported_adapter',
      retryable: false,
      provider: provider.name,
    });
  }
  return entry.stream(provider, model, request);
}
