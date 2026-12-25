# Contributing to RelayWeave

Thanks for contributing! RelayWeave aims to stay small, auditable, fast, and **zero-dependency** at runtime.

## Guidelines

1. **No runtime dependencies:** Use Node.js 22+ built-in APIs (`node:*`).
2. **Preserve local-first privacy:** Never log prompts, completions, Authorization headers, or API keys.
3. **Add tests:** Every bug fix or feature should include unit or HTTP integration tests using `node:test`.
4. **Match formatting:** ESM modules, 2-space indentation, explicit error classes (`RelayError`).

## Local Development Workflow

```bash
node bin/relayweave.js doctor
npm run check
npm test
node bin/relayweave.js demo
```

## Good First Issues

- Tool-calling / function-calling normalization across OpenAI and Anthropic adapters.
- Streaming Fusion (emitting provisional candidate status before synthesis).
- Export/import encrypted provider profiles.
- Additional unit tests for malformed upstream SSE edge cases.
