import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  formatAnthropicResponse,
  parseAnthropicRequest,
} from '../src/adapters/anthropic.js';
import { formatOllamaResponse, parseOllamaRequest } from '../src/adapters/ollama.js';
import { formatOpenAIResponse, parseOpenAIRequest } from '../src/adapters/openai.js';

describe('protocol adapters translation', () => {
  it('parses and formats OpenAI chat requests and responses', () => {
    const req = parseOpenAIRequest({
      model: 'auto:latency',
      temperature: 0.3,
      messages: [
        { role: 'system', content: 'Be brief.' },
        { role: 'user', content: [{ type: 'text', text: 'Hello' }] },
      ],
    });
    assert.equal(req.model, 'auto:latency');
    assert.equal(req.messages[1].content, 'Hello');

    const res = formatOpenAIResponse({
      id: 'req_1',
      model: 'gpt-4o-mini',
      provider: 'OpenAI',
      content: 'Hi!',
      finishReason: 'stop',
      usage: { inputTokens: 5, outputTokens: 2, totalTokens: 7 },
    });
    assert.equal(res.object, 'chat.completion');
    assert.equal(res.choices[0].message.content, 'Hi!');
    assert.equal(res.usage.total_tokens, 7);
  });

  it('parses and formats Anthropic Messages requests and responses', () => {
    const req = parseAnthropicRequest({
      model: 'auto',
      system: 'Answer in Persian.',
      max_tokens: 256,
      messages: [{ role: 'user', content: [{ type: 'text', text: 'سلام' }] }],
    });
    assert.equal(req.messages[0].role, 'system');
    assert.equal(req.messages[0].content, 'Answer in Persian.');
    assert.equal(req.maxTokens, 256);

    const res = formatAnthropicResponse({
      id: 'req_2',
      model: 'claude-3-5-sonnet-latest',
      provider: 'Anthropic',
      content: 'درود!',
      finishReason: 'length',
      usage: { inputTokens: 4, outputTokens: 3, totalTokens: 7 },
    });
    assert.equal(res.type, 'message');
    assert.equal(res.stop_reason, 'max_tokens');
    assert.equal(res.content[0].text, 'درود!');
  });

  it('parses and formats Ollama chat requests and responses', () => {
    const req = parseOllamaRequest({
      model: 'auto:cost',
      stream: false,
      options: { temperature: 0.2, num_predict: 128 },
      messages: [{ role: 'user', content: 'ping' }],
    });
    assert.equal(req.temperature, 0.2);
    assert.equal(req.maxTokens, 128);

    const res = formatOllamaResponse({
      model: 'llama3.2',
      content: 'pong',
      finishReason: 'stop',
      usage: { inputTokens: 2, outputTokens: 1, totalTokens: 3 },
    });
    assert.equal(res.done, true);
    assert.equal(res.message.content, 'pong');
    assert.equal(res.eval_count, 1);
  });
});
