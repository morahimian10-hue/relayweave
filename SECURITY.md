# Security Policy

## Local-First Defaults

- RelayWeave binds to `127.0.0.1` by default.
- Upstream provider keys are encrypted with **AES-256-GCM** using either `RELAYWEAVE_MASTER_KEY` or a local `master.key` file (`0o600` on POSIX systems).
- Gateway client keys (`rw-...`) are stored strictly as SHA-256 digests and verified using `crypto.timingSafeEqual`.
- Request logs never record prompt content, model output content, authorization headers, or upstream API keys.

## Hardening When Exposing Beyond Localhost

1. Set a strong 32-byte `RELAYWEAVE_MASTER_KEY` via your secret manager or environment.
2. Set `RELAYWEAVE_ADMIN_TOKEN` so `/api/*` admin endpoints require bearer authentication.
3. Enable `requireAuth: true` in routing policy and issue per-client `rw-...` keys.
4. Terminate TLS in front of RelayWeave using a trusted reverse proxy (e.g., Caddy or nginx).

## Reporting a Vulnerability

Please report security issues privately through the repository's security advisory channel (once hosted on GitHub) rather than opening a public issue with exploit details. Include reproduction steps, affected version, and impact.
