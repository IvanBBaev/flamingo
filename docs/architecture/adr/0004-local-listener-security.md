# ADR 0004 — Our process owns the only reachable listener

- **Status:** Accepted (2026-11-29, W0-02)
- **Date:** 2026-11-28
- **Sources:** synthesis S-12; SEC-2, SEC-3, SEC-F1; joint session (ARC + SEC)

## Context

`llama-server` has no API key by default and its CORS handling reflects the caller's origin
with credentials. Any web page the user opens could talk to a model on a loopback port, and a
DNS-rebinding page could pass a Host check that is not enforced.

## Decision

1. The engine listens on a UNIX socket in a per-run `0700` directory under `~/.memfit/run/`.
   If the probed version has no socket support, it listens on loopback on a random port with
   a random per-run `--api-key` known only to the gateway.
2. The gateway listens on `127.0.0.1` only (never `0.0.0.0`, never `::`), on a configured or
   random port.
3. Every request needs `Authorization: Bearer <token>`. The token is 32 random bytes, stored
   in the macOS Keychain, or in a `0600` file if the Keychain is unavailable.
4. `Host` must be `127.0.0.1:<port>` or `localhost:<port>`. `Origin`, if present, must be in
   an allow-list that is empty by default. No CORS headers are sent unless an origin is
   allow-listed. Preflight from other origins gets 403.
5. The gateway proxies requests and streams; it does not interpret prompts, log them or cache
   them. Request size, header size and concurrent streams are capped.
6. The engine gets a scrubbed environment (`PATH`, `HOME`, `TMPDIR`, `LANG` only).

## Consequences

- `connect` writes the gateway URL and token into agent config, never the engine's address.
- Security tests in `packages/gateway` cover: missing / wrong token, foreign Host, foreign
  Origin, rebinding Host, oversized request, socket and directory modes.

## Revisit when

Upstream ships secure defaults that make the gateway redundant; the gateway then stays as a
thin auth layer.
