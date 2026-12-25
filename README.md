# RelayWeave

**RelayWeave** is a zero-dependency, local-first multi-provider LLM routing gateway built on Node.js 22+. It exposes unified **OpenAI**, **Anthropic Messages**, and **Ollama** HTTP endpoints backed by an **AES-256-GCM encrypted SQLite credential vault**, adaptive routing strategies, per-route circuit breakers, transparent failover, and optional concurrent response fusion.

> Persian guide: [README.fa.md](README.fa.md) · Architecture: [ARCHITECTURE.md](ARCHITECTURE.md) · Security: [SECURITY.md](SECURITY.md)

## Why RelayWeave?

When working across multiple cloud and local model providers, applications end up coupling to inconsistent SDKs, storing plaintext API keys in `.env` files, and breaking whenever a single upstream returns `429 Too Many Requests` or `5xx`.

RelayWeave solves this locally with **zero third-party runtime dependencies**:

- **Zero Supply-Chain Bloat:** Runs purely on Node.js 22+ built-ins (`node:http`, `node:crypto`, `node:sqlite`, native `fetch`, and `node:test`).
- **Encrypted Credential Vault:** Provider keys are encrypted at rest with **AES-256-GCM** (random 12-byte IV, authenticated tag, versioned envelope) in SQLite. Client gateway keys (`rw-...`) are stored strictly as SHA-256 hashes and verified in constant time.
- **Cross-Protocol Translation & Tool-Calling:** Call OpenAI `/v1/chat/completions`, Anthropic `/v1/messages`, or Ollama `/api/chat` (streaming SSE/NDJSON or non-streaming) and route transparently to any configured adapter (`openai-compatible`, `anthropic`, `gemini`, `ollama`, or `mock`) — including normalized `tools`, `tool_choice`, `tool_calls`/`tool_use`, and `tool_result` loops.
- **Adaptive Routing (5 Strategies):** `auto:fallback`, `auto:latency` (EWMA), `auto:round-robin` (weighted), `auto:cost`, and `auto:quality` — plus explicit `provider-id/model` pinning.
- **Circuit Breakers & Failover:** Automatic `CLOSED -> OPEN -> HALF_OPEN` state machine with `Retry-After` respect on `429` responses and pre-stream failover so partial streams are never corrupted.
- **Concurrent Response Fusion (`model: "fusion"`):** Dispatches a prompt to top-N healthy routes in parallel and optionally synthesizes a unified answer with a judge route (gracefully falling back to the best candidate if synthesis fails).
- **Privacy-First Observability:** Logs metadata only (route, status, latency, token counts, failover hops) — never prompts, completions, or keys — plus Prometheus metrics at `GET /metrics`.
- **Offline Bilingual Dashboard:** Built-in dark web UI at `http://127.0.0.1:8787/` with instant **English / فارسی (RTL)** switching, zero CDN calls, and a live playground.

## Quick Start

Requires **Node.js 22.5+** (tested on Node 22.15). No `npm install` is required.

```bash
# 1. Verify runtime prerequisites
node bin/relayweave.js doctor

# 2. Launch immediately with safe local mock routes (no API keys needed)
node bin/relayweave.js demo
```

Open `http://127.0.0.1:8787/` in your browser to explore the dashboard, test `auto:fallback` (simulating a `429` failover), or try `fusion` mode.

### Running with Real Providers

```bash
# Initialize vault and create a local gateway key
node bin/relayweave.js init

# Add a provider (API key is encrypted immediately with AES-256-GCM)
node bin/relayweave.js provider add \
  --name "Groq" \
  --adapter openai-compatible \
  --base-url "https://api.groq.com/openai/v1" \
  --models "llama-3.3-70b-versatile" \
  --api-key "YOUR_KEY"

# Start the gateway on localhost
node bin/relayweave.js start --port 8787
```

## Example Usage

### curl (OpenAI-compatible)

```bash
curl http://127.0.0.1:8787/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{
    "model": "auto:fallback",
    "messages": [{"role": "user", "content": "Explain circuit breakers concisely."}]
  }'
```

### Anthropic Messages API

```bash
curl http://127.0.0.1:8787/v1/messages \
  -H "Content-Type: application/json" \
  -d '{
    "model": "auto:quality",
    "max_tokens": 256,
    "system": "Be concise.",
    "messages": [{"role": "user", "content": "Compare EWMA and moving averages."}]
  }'
```

See [examples/](examples/) for ready-to-run Node.js scripts and curl commands.

## Configuration & Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `RELAYWEAVE_PORT` | `8787` | HTTP server port |
| `RELAYWEAVE_HOST` | `127.0.0.1` | Bind address (loopback recommended) |
| `RELAYWEAVE_DATA_DIR` | `~/.relayweave` | Directory storing SQLite DB and `master.key` |
| `RELAYWEAVE_MASTER_KEY` | auto-generated | Optional 32-byte key (64 hex chars or base64) |
| `RELAYWEAVE_ADMIN_TOKEN` | unset | Required if exposing `/api/*` beyond localhost |

## Running Tests

```bash
npm test
```

The test suite uses Node's built-in `node:test` runner and covers AES-256-GCM vault integrity, SQLite storage isolation, circuit-breaker transitions, routing strategies, Fusion synthesis, protocol adapters, and end-to-end HTTP integration tests against real loopback upstream servers.

## Docker

```bash
docker compose up --build
```

### Using with Local Ollama (Zero API Keys)

```bash
# Register your local Ollama instance
node bin/relayweave.js provider add \
  --name "Ollama Local" \
  --adapter ollama \
  --base-url "http://127.0.0.1:11434" \
  --models "llama3.2,qwen2.5-coder"
```

### Tool-Calling Loop Example

```bash
node examples/client-tools.mjs
```

### Publishing to npm (Optional)

`package.json` includes `files`, `exports`, `repository`, and `bin` metadata. To inspect the tarball before publishing with your own npm account:

```bash
npm pack --dry-run
```

## Honest Scope & Limitations

- `RelayWeave` is a local routing gateway; it **does not** provide free model tokens or bypass provider quotas/terms of service. You bring your own API keys or local models (such as Ollama or LM Studio).
- Streaming tool-call delta assembly, vision/binary payloads, and audio/video endpoints are outside the v0.2.0 scope; the canonical IR currently handles text chat, streaming, non-streaming cross-protocol tool-calling, and reliability.
- `node:sqlite` is currently marked experimental in Node.js 22.

## Contributing & License

Contributions are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md) and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).  
Licensed under the [MIT License](LICENSE).
