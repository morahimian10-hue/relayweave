/**
 * Built-in provider catalog presets.
 * These are protocol templates with official public endpoint bases — users supply their own keys.
 */
export const PROVIDER_PRESETS = [
  {
    id: 'openai',
    label: 'OpenAI',
    adapter: 'openai-compatible',
    baseUrl: 'https://api.openai.com/v1',
    defaultModels: ['gpt-4o-mini', 'gpt-4o'],
    requiresKey: true,
    defaultQuality: 90,
    defaultCostPer1M: 0.6,
  },
  {
    id: 'anthropic',
    label: 'Anthropic',
    adapter: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    defaultModels: ['claude-3-5-sonnet-latest', 'claude-3-5-haiku-latest'],
    requiresKey: true,
    defaultQuality: 94,
    defaultCostPer1M: 3.0,
  },
  {
    id: 'gemini',
    label: 'Google Gemini',
    adapter: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModels: ['gemini-2.0-flash', 'gemini-1.5-pro'],
    requiresKey: true,
    defaultQuality: 88,
    defaultCostPer1M: 0.35,
  },
  {
    id: 'groq',
    label: 'Groq',
    adapter: 'openai-compatible',
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModels: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'],
    requiresKey: true,
    defaultQuality: 82,
    defaultCostPer1M: 0.25,
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    adapter: 'openai-compatible',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModels: ['meta-llama/llama-3.3-70b-instruct', 'google/gemini-2.0-flash-001'],
    requiresKey: true,
    defaultQuality: 84,
    defaultCostPer1M: 0.4,
  },
  {
    id: 'mistral',
    label: 'Mistral AI',
    adapter: 'openai-compatible',
    baseUrl: 'https://api.mistral.ai/v1',
    defaultModels: ['mistral-small-latest', 'mistral-large-latest'],
    requiresKey: true,
    defaultQuality: 83,
    defaultCostPer1M: 0.3,
  },
  {
    id: 'cerebras',
    label: 'Cerebras',
    adapter: 'openai-compatible',
    baseUrl: 'https://api.cerebras.ai/v1',
    defaultModels: ['llama3.1-8b', 'llama-3.3-70b'],
    requiresKey: true,
    defaultQuality: 80,
    defaultCostPer1M: 0.2,
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    adapter: 'openai-compatible',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModels: ['deepseek-chat', 'deepseek-reasoner'],
    requiresKey: true,
    defaultQuality: 88,
    defaultCostPer1M: 0.5,
  },
  {
    id: 'ollama',
    label: 'Ollama (Local)',
    adapter: 'ollama',
    baseUrl: 'http://127.0.0.1:11434',
    defaultModels: ['llama3.2', 'qwen2.5-coder'],
    requiresKey: false,
    defaultQuality: 74,
    defaultCostPer1M: 0.0,
  },
  {
    id: 'lmstudio',
    label: 'LM Studio (Local)',
    adapter: 'openai-compatible',
    baseUrl: 'http://127.0.0.1:1234/v1',
    defaultModels: ['local-model'],
    requiresKey: false,
    defaultQuality: 72,
    defaultCostPer1M: 0.0,
  },
  {
    id: 'custom-openai',
    label: 'Custom OpenAI-Compatible',
    adapter: 'openai-compatible',
    baseUrl: 'http://127.0.0.1:8000/v1',
    defaultModels: ['default-model'],
    requiresKey: false,
    defaultQuality: 75,
    defaultCostPer1M: 0.0,
  },
  {
    id: 'mock',
    label: 'Mock Simulator (Demo / Test)',
    adapter: 'mock',
    baseUrl: 'mock://local',
    defaultModels: ['mock-fast', 'mock-smart'],
    requiresKey: false,
    defaultQuality: 80,
    defaultCostPer1M: 0.0,
  },
];

export const ROUTING_STRATEGIES = [
  'auto:fallback',
  'auto:latency',
  'auto:round-robin',
  'auto:cost',
  'auto:quality',
];

export const ADAPTER_TYPES = ['openai-compatible', 'anthropic', 'gemini', 'ollama', 'mock'];

/**
 * Helper to look up a preset by id.
 */
export function getPresetById(id) {
  return PROVIDER_PRESETS.find((p) => p.id === id) ?? null;
}
