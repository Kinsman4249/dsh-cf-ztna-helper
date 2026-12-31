# Tunnel inference investigation notes

Status: root cause identified and fixed on the connector host; client-side
verification on Windows DSH Desktop and Linux DSH web still pending. Last
updated: 2026-12-30.

This file is tracked on purpose so the investigation is carried with the
repository. `handoff.md` and `undo.md` are gitignored and do not go to GitHub.

## Current symptoms

- Windows DSH Desktop: browser sign-in works; inference fails with
  `terminated: other side closed (UND_ERR_SOCKET)` after retries. Model
  discovery works through the tunnel.
- Linux DSH web: inference fails with
  `terminated: Stream closed with error code NGHTTP2_INTERNAL_ERROR
  (ERR_HTTP2_STREAM_ERROR)` after retries. Model discovery works.
- Linux browser sign-in: `cloudflared access login` does not pop a browser when
  a valid cached token exists; it returns the token silently. The plugin's
  repaired `BROWSER` path and manual fallback were fixed in commit 7b8f27c.

## Root cause

The connector launch agent was running the app-bundle binary at
`/Applications/Cloudflared.app/Contents/MacOS/cloudflared`, an ad-hoc-signed
build (SHA-256
`c92876f514d153cfacda179ec7ef79d202fe203d55c5602c7db3f84336581138`), instead of
the Developer ID-signed standalone CLI binary at
`~/.local/bin/cloudflared` (Cloudflare Inc., 68WVV388M8, SHA-256
`fc141a98e7ea45a691b9c5b72fde614b1e5f17bf4ae3e499084a8da6d6595082`). Both
report cloudflared 2026.12.2, but they behave differently on this host:

- App-bundle binary with default QUIC: sustained streaming completions reset
  after about 3.2 seconds. curl reported `INTERNAL_ERROR` (HTTP/2 stream error)
  and the connector logged `unexpected EOF` on the origin connection.
- App-bundle binary with `--protocol http2`: all four connections registered
  with `protocol=http2`, then the edge closed every connection about 3 seconds
  later with `connection with edge closed`. The connections retried and flapped,
  `cloudflared_tunnel_ha_connections` stayed 0, and `/v1/models` returned 502.
- Standalone CLI binary with default QUIC: 4 HA connections, 0 errors, and
  two 700-token streaming completions completed in about 7 seconds each with
  `[DONE]`.
- Standalone CLI binary with `--protocol http2`: also kept 4 HA connections
  and completed both long streams with 0 errors. HTTP/2 is not required once
  the correct binary is used.

The earlier hypothesis that large POST bodies alone were cut off over QUIC was
incomplete. On this connector host:

- Direct origin `http://192.168.1.137:8000`: two 700-token streams completed in
  about 6.7 seconds; 25/25 earlier POSTs from 50KB to 250KB also passed.
- Through the app-bundle connector: invalid-JSON POSTs of 250KB, 500KB, and
  1MB passed (422 in 0.5-1.25s), 220-token streams passed in about 2.3s, and
  700-token streams failed at about 3.2s. The trigger was sustained response
  streaming, not request body size alone.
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
  origin sends `Content-Type: text/event-stream`; oMLX sends
  `text/event-stream; charset=utf-8`, so streaming is enabled.
- The upstream reports cited earlier match transport instability symptoms but
  do not describe this app-bundle binary behavior:
  - https://github.com/cloudflare/cloudflared/issues/1852
  - https://github.com/cloudflare/cloudflared/issues/1861
- Community reports also describe HTTP/2 connections closing with
  `connection with edge closed` on macOS and Windows; do not deploy HTTP/2 on
  the app-bundle binary as a fix.

## Fix applied on the tunnel connector host

The launch agent now runs the standalone CLI binary with default QUIC and
auto-updates enabled on the Mac tunnel host:

```text
/Users/someone_else/.local/bin/cloudflared tunnel --edge-bind-address 192.168.1.137 run --token-file "$HOME/Library/Application Support/com.cloudflare.cloudflared/token"
```

The tunnel host receives cloudflared security updates automatically; the
repository, plugin download fallback, and bootstrap scripts keep the pinned
2026.12.2 version for other machines. The launch agent was restarted and
verified on 2026-12-30:

- `plutil -lint` passed; launchd state is running.
- Startup logs show `Autoupdate frequency is set autoupdateFreq=86400000`,
  `Initial protocol quic`, and four registered `protocol=quic` connections.
- `cloudflared_tunnel_ha_connections` is 4 and
  `cloudflared_tunnel_request_errors` is 0.
- Final tunnel checks: discovery 200 (6 models), two 700-token streams
  completed in about 6.9 seconds with `[DONE]`, one post-restart stream
  completed in about 7.1 seconds, and two 1MB invalid POSTs returned 422 in
  about 1.26 seconds.
- The cached Cloudflare Access token was expired and was refreshed through
  `cloudflared access login` with browser approval; it is valid until
  2027-01-01.

Rollback snapshots are recorded in the local gitignored `undo.md`.

## Pickup checklist for client-side verification

1. Confirm the connector host is running the standalone CLI binary, not the
   app-bundle binary:
   - Check the launch agent `ProgramArguments` and the running process path.
   - Startup logs should show `Initial protocol quic` and four connections.
2. Test inference on both clients with the cf-test provider:
   - Windows DSH Desktop: expect no `UND_ERR_SOCKET` and a completed stream.
   - Linux DSH web: expect no `NGHTTP2_INTERNAL_ERROR` and a completed stream.
   - Keep model discovery (`GET /models`) as the control.
3. If a client still fails, capture the connector binary path, connector logs,
   Cloudflare Ray IDs, client error code, request duration and size, and
   whether the client used IPv4/IPv6. Compare against direct origin access and
   a shorter stream.
4. Do not apply `--protocol http2` to the app-bundle binary; it caused edge
   closes and 502s here. If HTTP/2 is needed, use the standalone CLI binary and
   verify `ha_connections` stays at 4.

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
- Tests: 37 ZTNA + 12 regression tests pass. Headless DSH inference through the
  tunnel returned `tunnel-ok` before the connector binary fix.

## Secret handling

Do not print or commit `CF_Authorization` token values, API keys, tunnel
tokens, or connector credentials. Capture only metadata and redacted headers
in investigation artifacts.
