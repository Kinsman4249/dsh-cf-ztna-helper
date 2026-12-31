# Tunnel inference troubleshooting notes

Status: root cause identified and fixed on the connector host; client-side
verification on other platforms remains a follow-up.

This file is tracked so the investigation is carried with the repository.
Local rollback and handoff notes stay gitignored and are not part of the repo.

## Symptoms

- Model discovery through a Cloudflare Access tunnel works, but inference
  fails with socket or stream errors:
  - Windows: `terminated: other side closed (UND_ERR_SOCKET)` after retries.
  - Linux: `terminated: Stream closed with error code NGHTTP2_INTERNAL_ERROR
    (ERR_HTTP2_STREAM_ERROR)` after retries.
- Linux browser sign-in: `cloudflared access login` does not pop a browser when
  a valid cached token exists; it returns the token silently. The plugin's
  repaired `BROWSER` path and manual fallback were fixed in commit 7b8f27c.

## Root cause

A macOS connector launch agent was running the cloudflared app-bundle binary
(`/Applications/Cloudflared.app/Contents/MacOS/cloudflared`) instead of the
standalone Developer ID-signed CLI binary (for example
`~/.local/bin/cloudflared`). Both reported cloudflared 2026.12.2, but the
app-bundle binary behaved differently on the connector host:

- With default QUIC, sustained streaming completions reset after about 3
  seconds. curl reported `INTERNAL_ERROR` (HTTP/2 stream error) and the
  connector logged `unexpected EOF` on the origin connection.
- With `--protocol http2`, all four connections registered with
  `protocol=http2`, then the edge closed every connection about 3 seconds
  later with `connection with edge closed`. Connections retried and flapped,
  `cloudflared_tunnel_ha_connections` stayed 0, and `/v1/models` returned 502.
- With the standalone CLI binary and default QUIC, 4 HA connections stayed
  registered, 0 errors were logged, and long streaming completions finished
  with `[DONE]`.
- The standalone CLI binary also kept HTTP/2 stable, so HTTP/2 was not
  required once the correct binary was used.

The earlier hypothesis that large POST bodies alone were cut off over QUIC was
incomplete. On the tested connector host:

- Direct origin streams completed normally.
- Through the app-bundle connector, invalid-JSON POSTs from 250KB to 1MB
  passed (422 in 0.5-1.25s), short streams passed, and sustained streams
  failed after about 3 seconds. The trigger was sustained response streaming,
  not request body size alone.
- `Accept-Encoding: identity`, cloudflared-style `Host` and `User-Agent`
  headers, removing `--edge-bind-address`, and `--region us` did not change
  the app-bundle failure.

## Online guidance checked

- Cloudflare run parameters confirm `--protocol http2` or
  `TUNNEL_TRANSPORT_PROTOCOL=http2` is valid for remotely managed tunnels, and
  QUIC is the recommended default:
  https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/configure-tunnels/run-parameters/#protocol
- Cloudflare troubleshooting confirms outbound TCP/UDP port 7844 and notes
  that only one cloudflared service instance should run on a machine:
  https://developers.cloudflare.com/tunnel/troubleshooting/
- Cloudflare's streaming guidance says responses are buffered unless the
  origin sends `Content-Type: text/event-stream`.
- Related upstream reports describe transport instability symptoms but do not
  describe this app-bundle binary behavior:
  - https://github.com/cloudflare/cloudflared/issues/1852
  - https://github.com/cloudflare/cloudflared/issues/1861
- Community reports also describe HTTP/2 connections closing with
  `connection with edge closed` on macOS and Windows; do not deploy HTTP/2 on
  the app-bundle binary as a fix.

## Fix on the connector host

Run the standalone CLI binary with default QUIC and auto-updates enabled on
the connector host:

```text
cloudflared tunnel [--edge-bind-address HOST_IP] run --token-file TOKEN_FILE
```

Use the standalone CLI path and keep any existing edge-bind-address and
token-file arguments configured for the tunnel. The connector host receives
cloudflared security updates automatically; the repository, plugin download
fallback, and bootstrap scripts keep the pinned 2026.12.2 version for other
machines.

Verify the connector after restarting:

- The launch agent plist is valid and launchd reports it running.
- Startup logs show the standalone CLI path, `Initial protocol quic`, and four
  registered `protocol=quic` connections. Auto-update logging is enabled when
  auto-updates are configured.
- `cloudflared_tunnel_ha_connections` is 4 and
  `cloudflared_tunnel_request_errors` is 0.
- Discovery returns 200, a sustained streaming completion finishes with
  `[DONE]`, and a 1MB invalid POST returns 422 promptly.
- The cached Cloudflare Access token is valid; if expired, sign in again.

## Pickup checklist for client-side verification

1. Confirm the connector host is running the standalone CLI binary, not the
   app-bundle binary:
   - Check the launch agent `ProgramArguments` and the running process path.
   - Startup logs should show `Initial protocol quic` and four connections.
2. Test inference on Windows and Linux clients with the tunnel provider:
   - Windows: expect no `UND_ERR_SOCKET` and a completed stream.
   - Linux: expect no `NGHTTP2_INTERNAL_ERROR` and a completed stream.
   - Keep model discovery (`GET /models`) as the control.
3. If a client still fails, capture the connector binary path, connector logs,
   Cloudflare Ray IDs, client error code, request duration and size, and
   whether the client used IPv4/IPv6. Compare against direct origin access and
   a shorter stream.
4. Do not apply `--protocol http2` to the app-bundle binary; it caused edge
   closes and 502s in testing. If HTTP/2 is needed, use the standalone CLI
   binary and verify `ha_connections` stays at 4.

## Plugin changes already committed

- Linux manual sign-in commands now include the repaired `BROWSER=...` prefix.
- Invalid or non-executable `BROWSER` values are repaired for the cloudflared
  child; `XDG_CURRENT_DESKTOP=X-Generic` keeps `xdg-open` from ignoring
  `BROWSER` on GNOME/KDE/XFCE.
- Request routing metadata is recorded only after cookie injection succeeds,
  so a failed request-headers hook cannot poison the next request's sign-in
  mode.
- README and AGENTS document the tunnel connector binary fix and the Linux
  browser behavior.
- Tests: 37 ZTNA + 12 regression tests pass.

## Secret handling

Do not print or commit `CF_Authorization` token values, API keys, tunnel
tokens, or connector credentials. Capture only metadata and redacted headers
in investigation artifacts.
