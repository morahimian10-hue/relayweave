# Architecture

RelayWeave translates heterogeneous client protocols into a small canonical intermediate representation (IR), applies routing and circuit-breaker policies, and dispatches to protocol-specific upstream adapters.

```mermaid
flowchart LR
  Clients["Clients (OpenAI / Anthropic / Ollama / Dashboard)"] --> Server["HTTP Server & Auth / CSP Middleware"]
  Server --> Router["RelayRouter (Strategies + Fusion)"]
  Router --> CB["CircuitBreaker (CLOSED / OPEN / HALF_OPEN)"]
  Router --> Store["RelayStore (SQLite + AES-256-GCM Vault)"]
  Router --> Adapters["Protocol Adapters"]
  Adapters --> OAI["openai-compatible"]
  Adapters --> ANT["anthropic"]
  Adapters --> GEM["gemini"]
  Adapters --> OLL["ollama"]
  Adapters --> MOCK["mock (offline tests/demo)"]
```

## Request Lifecycle

1. **Ingress & Guardrails (`src/server.js`)**: Enforces body size limit (`maxBodyBytes`), optional gateway key authentication (`SHA-256` + `crypto.timingSafeEqual`), localhost admin restriction / CSRF origin check, and strict CSP/security headers.
2. **Protocol Normalization (`src/adapters/*`, `src/ir.js`)**: Converts incoming OpenAI, Anthropic Messages, or Ollama payloads into a `CanonicalRequest`.
3. **Directive Resolution & Candidate Ordering (`src/router.js`)**:
   - `auto` / `auto:fallback`: lowest `priority` first.
   - `auto:latency`: lowest recorded EWMA latency first.
   - `auto:cost`: lowest configured `costPer1M` first.
   - `auto:quality`: highest `qualityScore` first.
   - `auto:round-robin`: weighted cyclic rotation across healthy candidates.
   - `fusion`: parallel top-N dispatch followed by optional judge synthesis.
   - `<providerId>/<model>`: explicit route pin.
4. **Eligibility Filtering**: Excludes disabled providers, routes whose daily request cap is reached, and routes with an `OPEN` circuit breaker.
5. **Dispatch & Failover**:
   - Retries next eligible candidate on retryable pre-stream failures (`408`, `429`, `500`, `502`, `503`, `504`, timeout, or network error).
   - Never retries non-retryable client errors (`400`, `401`, `403`, `404`).
   - Updates `CircuitBreaker`, `route_stats` (EWMA latency & token counters), `daily_usage`, and metadata-only `request_logs`.

## Circuit Breaker State Machine

```mermaid
stateDiagram-v2
  [*] --> CLOSED
  CLOSED --> OPEN: consecutiveFailures >= threshold OR Retry-After
  OPEN --> HALF_OPEN: cooldown elapsed
  HALF_OPEN --> CLOSED: probe succeeds
  HALF_OPEN --> OPEN: probe fails
```

## Threat Model & Security Controls

| Concern | Control |
| --- | --- |
| Upstream API key leak from SQLite file | AES-256-GCM encryption (`v1:<iv>:<tag>:<ciphertext>`) with 12-byte random IV and authenticated tag |
| Gateway client key leak | SHA-256 hash stored only; compared via `timingSafeEqual`; plaintext displayed once at creation |
| Accidental secret/prompt logging | `request_logs` stores metadata only (no prompt, completion, headers, or API keys) |
| XSS in dashboard | Strict CSP (`script-src 'self'`) and pure DOM `textContent` rendering (no dynamic `innerHTML`) |
| CSRF on local admin endpoints | Cross-origin mutation blocking + loopback-only default + optional `RELAYWEAVE_ADMIN_TOKEN` |
| Supply-chain compromise | Zero third-party runtime dependencies |
