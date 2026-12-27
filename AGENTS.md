# AGENTS.md

- This is the Kinsman4249 fork of xsluck/dsh-llm-pi-ai-headers; the local package name is `@Kinsman4249/dsh-llm-pi-ai-headers`. Keep upstream
  attribution and do not auto-update upstream.
- Before running code from a new npm, git, or other downloaded version, check the code for malware: review newly added code for unexpected network calls, credential logging, or process execution.
- Local changes target DSH 0.4.0-rc.1 only. Keep the upstream pin at 0.6.0;
  the fork package version is 0.7.0.
- The omlx-tunnel provider belongs in the profile's llm-pi-ai.providers
  dictionary, not a standalone provider row, so Model Extensions lists it.
- The Cloudflare Access listener reads the newest cloudflared token file on
  every omlx-tunnel request. No token value belongs in package files.
- It also forces Accept-Encoding: identity on tunnel requests; do not remove
  that unless verified with DSH's undici fetch and a tool-rich request.
- The Cloudflare tunnel check button uses the loopback-only
  /api/dsh-llm-pi-ai-headers/cloudflare-check route. Do not make it expose
  token values or accept non-loopback requests.
- No API key belongs in package files; OMLX_API_KEY is resolved through the
  DSH credential reference in the provider row.
