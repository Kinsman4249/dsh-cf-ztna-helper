# Tunnel inference investigation notes

Status: root cause identified; tunnel-connector fix pending access to the host
that runs the connector. Last updated: 2026-12-30.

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

The Cloudflare tunnel connector is running cloudflared 2026.12.2 with its
default `auto` transport, which selects QUIC. Large POST bodies, and
intermittently smaller ones, are cut off over QUIC. The client sees a reset
HTTP/2 stream or a closed socket after roughly 3.5 seconds.

Evidence collected on the Linux client:

- Direct origin `http://192.168.1.137:8000`: 25/25 POSTs from 50KB to 250KB
  passed in 0.18-0.72s, so the origin is healthy.
- Through `https://inference.ethanantonio.com/v1/`:
  - Node default HTTP/2 passed 35/35 at 250KB, then failed 10/10 at
    500KB/1MB with `NGHTTP2_INTERNAL_ERROR`.
  - Node forced HTTP/1.1 failed at 500KB/1MB with `UND_ERR_SOCKET`.
  - curl HTTP/1.1 and HTTP/2 both failed at 500KB/1MB with partial SSE and a
    closed/reset connection.
  - Retrying the same 1MB request twice still failed 5/5 trials.
  - Forcing IPv4 helped curl at moderate sizes because IPv6 to Cloudflare was
    blackholed on this host; Node Happy Eyeballs connected over IPv4.
- The upstream symptoms match cloudflared issues:
  - https://github.com/cloudflare/cloudflared/issues/1852 (POST bodies cut off
    over QUIC)
  - https://github.com/cloudflare/cloudflared/issues/1861 (intermittent HTTP
    failures resolved by forcing HTTP/2 tunnel transport)

## Required fix on the tunnel connector host

Run the connector with HTTP/2 transport:

```text
cloudflared tunnel --protocol http2 run TUNNEL
```

or set `TUNNEL_TRANSPORT_PROTOCOL=http2` for the tunnel service, then restart
or recreate the connector. Startup logs should show `protocol=http2` for every
connection. Official parameter reference:
https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/configure-tunnels/run-parameters/#protocol

Windows manual run: add `--protocol http2` before `run`. Windows service:
edit `HKEY_LOCAL_MACHINE\SYSTEM\CurrentControlSet\Services\cloudflared`
`ImagePath` to include `--protocol http2` before `run`, then restart the
service. Linux service: edit the `cloudflared.service` `ExecStart`.

Do not treat forcing HTTP/1.1 in DSH or retrying as the fix; both failed at
large sizes in testing.

## Pickup checklist when access to the connector host is available

1. Confirm the connector version and current transport:
   - Check startup logs for `protocol=quic` or `protocol=http2`.
   - If metrics are exposed, check `cloudflared_tunnel_ha_connections` and the
     connection protocol in the connector logs.
2. Apply `--protocol http2` or `TUNNEL_TRANSPORT_PROTOCOL=http2` to the
   connector service or manual command.
3. Restart/recreate the connector and confirm every connection logs
   `protocol=http2`.
4. Test inference on both clients:
   - Windows DSH Desktop with the cf-test provider: expect no
     `UND_ERR_SOCKET` and a completed stream.
   - Linux DSH web with the cf-test provider: expect no
     `NGHTTP2_INTERNAL_ERROR` and a completed stream.
   - Keep model discovery (`GET /models`) as the control.
5. If failures remain, capture connector logs, Cloudflare Ray IDs, client
   error code, request body size, and whether the client used IPv4/IPv6.
   Compare against direct origin access and against a smaller request body.

## Plugin changes already committed

- Linux manual sign-in commands now include the repaired `BROWSER=...` prefix.
- Invalid or non-executable `BROWSER` values are repaired for the cloudflared
  child; `XDG_CURRENT_DESKTOP=X-Generic` keeps `xdg-open` from ignoring
  `BROWSER` on GNOME/KDE/XFCE.
- Request routing metadata is recorded only after cookie injection succeeds,
  so a failed request-headers hook cannot poison the next request's sign-in
  mode.
- README and AGENTS document the tunnel transport mitigation and the Linux
  browser behavior.
- Tests: 37 ZTNA + 12 regression tests pass. Headless DSH inference through the
  tunnel returned `tunnel-ok` before the connector change.

## Secret handling

Do not print or commit `CF_Authorization` token values, API keys, tunnel
tokens, or connector credentials. Capture only metadata and redacted headers
in investigation artifacts.
