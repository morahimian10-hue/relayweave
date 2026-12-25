# Changelog

All notable changes to RelayWeave are documented in this file.

## [0.2.0] - 2026-12-25

### Added
- **Cross-protocol tool-calling / function-calling normalization** across the canonical IR, OpenAI (`/v1/chat/completions`), Anthropic Messages (`/v1/messages`), Ollama (`/api/chat`), and deterministic `mock` adapter (supporting `tools`, `tool_choice`, `tool_calls`/`tool_use`, and `role: "tool"`/`tool_result` multi-turn loops).
- Offline tool-calling example in `examples/client-tools.mjs`.
- npm publish-ready package metadata (`exports`, `files`, `repository`, `homepage`, `bugs`, `author`).
- GitHub Actions `concurrency` cancellation and `timeout-minutes: 10` so stale runs do not pile up on public macOS runners.

### Changed
- `/health` now reports the live version directly from `package.json`.

## [0.1.0] - 2026-12-25

### Added
- Initial zero-dependency Node.js 22+ local-first gateway with AES-256-GCM SQLite vault, 5 routing strategies, circuit breakers, Response Fusion, Prometheus `/metrics`, CLI, offline bilingual EN/FA (RTL) dashboard, Docker setup, and cross-platform CI.
