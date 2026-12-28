# dsh-llm-pi-ai-headers

Let dsh support per-provider custom request headers, key-pool round-robin rotation, and automatic Cloudflare Access (ZTNA) sign-in while keeping the official `llm-pi-ai` adapter.

Older versions of this plugin disabled and replaced the official adapter, so they had to parse SSE streams themselves and carried contract risks like truncated arguments causing 400s and `reasoning_content` pass-back. This version uses the B approach: the official adapter stays intact (stream parsing, reasoning pass-back, tool calls, context-window checks, and the rest are all handled by the official pi-ai), and the plugin puts back the `user-agent` that the official adapter drops when filtering attribution headers at the last layer of the request, rotates multiple API keys into configured request headers, and adds Cloudflare Access handling for ZTNA-protected providers.

Typical uses:

- OpenCode Zen's free tier rejects non-opencode `User-Agent` values (HTTP 429/403). With this plugin, add `User-Agent: opencode/1.18.18` to the `opencode` provider and it works reliably.
- Configure several API keys for one provider; the plugin rotates them round-robin to get around single-key rate limits.
- Cloudflare Access (ZTNA) protected providers: sign in automatically when the Access session is missing or expired; subsequent requests carry the derived `CF_Authorization` cookie.

Package name: `@Kinsman4249/dsh-llm-pi-ai-headers` (upstream package `dsh-llm-pi-ai-headers`). Upstream source: [xsluck/dsh-llm-pi-ai-headers](https://github.com/xsluck/dsh-llm-pi-ai-headers).

## One-command setup

Install the portable cloudflared binary and add this plugin to the current DeepSeek Harness profile with one command.

macOS / Linux:

```bash
curl -fsSL https://raw.githubusercontent.com/Kinsman4249/dsh-llm-pi-ai-headers/main/bootstrap.sh | sh
```

Windows PowerShell:

```powershell
irm https://raw.githubusercontent.com/Kinsman4249/dsh-llm-pi-ai-headers/main/bootstrap.ps1 | iex
```

The bootstrap scripts are the source of truth; this README only exposes the one command. Both scripts:

1. Detect the OS and architecture and select the pinned portable cloudflared `2026.12.2` asset from the official Cloudflare GitHub releases.
2. Download over HTTPS and verify the pinned SHA-256 digest (Cloudflare publishes no release checksums file). Abort on a mismatch; nothing is installed.
3. Install cloudflared under the user's home: `~/.local/bin/cloudflared` on macOS/Linux, `%USERPROFILE%\.local\bin\cloudflared.exe` on Windows. No sudo, no admin rights, and no system-wide changes.
4. Find the current DSH profile: `DSH_PROFILE` wins; otherwise `desktop` if `$DSH_HOME/profiles/desktop` exists, else `web` if present. `DSH_HOME` defaults to `~/.dsh` (`%USERPROFILE%\.dsh` on Windows).
5. Add the plugin with `dsh plugin --profile <profile> add github:Kinsman4249/dsh-llm-pi-ai-headers`.
6. Print next steps. The scripts are idempotent: rerunning refreshes cloudflared and re-adds the plugin.

The scripts use `dsh` on PATH. A stock macOS app install does not put `dsh` on PATH, so `bootstrap.sh` also checks `/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh` and the user Applications path. On Linux it also checks `~/.local/bin/dsh` and `/usr/local/bin/dsh`. On Windows, install the DSH command so `dsh` is on PATH. To override, set `DSH_CLI` to the dsh executable path (or command name), and `DSH_PROFILE` or `DSH_HOME` for the profile. `DSH_DRY_RUN=1` prints the planned steps without downloading, installing, or changing the profile.

For a dry run through the one-liners:

```bash
curl -fsSL https://raw.githubusercontent.com/Kinsman4249/dsh-llm-pi-ai-headers/main/bootstrap.sh | DSH_DRY_RUN=1 sh
```

```powershell
$env:DSH_DRY_RUN = '1'; irm https://raw.githubusercontent.com/Kinsman4249/dsh-llm-pi-ai-headers/main/bootstrap.ps1 | iex
```

After it finishes, restart DSH and hard-refresh the browser. The Cloudflare Access sign-in opens automatically on the first challenged request.

## Changes in this fork

- Package renamed to `@Kinsman4249/dsh-llm-pi-ai-headers`; bundle row, client module id, installer message, metadata, and install docs updated.
- README rewritten English-only in direct practical voice.
- Added icon.svg and wired icon metadata and exports.
- Fork features: Cloudflare Access tunnel provider (`omlx-tunnel`), request-headers listener that injects `CF_Authorization` and sets `Accept-Encoding: identity`, tunnel check card/button, and the Model Extensions note for built-in headers.
- Automatic Cloudflare Access (ZTNA) sign-in: error-driven cookie injection and interactive `cloudflared access login` for the configured override provider (derived from its `baseURL`) and challenge-learned providers; challenge detection (302 to `*.cloudflareaccess.com/cdn-cgi/access/`, `www-authenticate: Cloudflare-Access`, final URL at `cloudflareaccess.com/cdn-cgi/access/`); optional `cloudflareAccess` row (`enabled`, provider, tokenGlob, cookieName, loginUrl, cloudflaredPath); per-hostname login lock; no auto-retry; plain endpoints never authenticated.
- Cordis service `llmPiAiHeadersCloudflare` (`ensureLogin({baseURL})`, `detectChallenge`, `ztnaFromBaseURL`, `cookieForHostname`) and loopback-only bridge route `POST /api/dsh-llm-pi-ai-headers/cloudflare-login`.
- Cross-platform cloudflared resolution with verified auto-download fallback (pinned 2026.12.2, SHA-256 digests), plus portable one-command bootstrap scripts `bootstrap.sh` and `bootstrap.ps1`.
- Optional pollmodels hook uses the Cordis service when present; pollmodels runs unchanged when this plugin is absent.
- Release history and tags are in [CHANGELOG.md](CHANGELOG.md); upstream pin stays 0.6.0 and fork package version is 0.8.0 (current release v0.10.0).

## Pinning for cybersecurity

This repo pins upstream fork [xsluck/dsh-llm-pi-ai-headers](https://github.com/xsluck/dsh-llm-pi-ai-headers) at upstream package version `0.6.0` for cybersecurity reasons. The automated tooling chain checks downloaded upstream code to prevent upstream attacks, and the local repo keeps the reviewed upstream version fixed. Local fork changes on top of the pinned upstream are listed under Changes in this fork.

The bootstrap scripts and the plugin's cloudflared auto-download pin cloudflared `2026.12.2` and verify SHA-256 digests. Cloudflare publishes no release checksums file ([cloudflare/cloudflared issue #1617](https://github.com/cloudflare/cloudflared/issues/1617)), so the plugin author pins the digests; downloads use only official GitHub release assets over HTTPS. Before running code from a new npm, git, or downloaded version, including any auto-downloaded cloudflared binary, review the new code for malware per [AGENTS.md](AGENTS.md).

## DSH compatibility

Tested DeepSeek Harness versions and the release/branch to use for each:

| DSH version | Release/branch to use | Verification notes |
|---|---|---|
| `0.4.0-rc.1` | `main`, release `v0.10.0` (fork package `0.8.0`; upstream pin `0.6.0`) | DSH 0.4.0-rc.1 testing: macOS live verification plus unit tests; Windows/Linux live runs not yet verified |

## Features

- Per-provider request headers: the editor appears in the Settings sidebar "Model Extensions" section, between "Models" and "Plugins".
- Key round-robin: configure multiple API keys for one provider; each request picks the next key in order and injects it into the chosen header (default `Authorization`). This fits multi-key rate-limit rotation.
- Per-provider retry policy: the same section edits the official `retryPolicy` fields - mode (limited or unlimited retries), max retries, retryable error codes (multi-select Chinese labels plus custom codes), and backoff parameters (initial delay, max delay, jitter ratio) - with one-click restore to defaults.
- Official config entry stays unchanged: it writes the official `llm-pi-ai.providers.<route>.headers` / `.retryPolicy` fields, so hand-written `settings.yaml` and UI edits are equivalent. The Models page and Settings page stay as official as before.
- Automatic User-Agent restoration: the official adapter filters `user-agent` as a reserved attribution header (`requestHeaders()`). This plugin restores it in the lower pi-ai `transformHeaders` hook after all headers are merged, so it reaches the final request headers; other custom headers are sent as the official stack sends them.
- Full official adapter capability: reasoning pass-back, SSE parsing, tool calls, context-window checks, and the rest behave exactly as they do without the plugin.
- Automatic Cloudflare Access (ZTNA) sign-in: derived from the override provider's `baseURL` and observed challenges; see "Automatic Cloudflare Access sign-in". Plain endpoints are never authenticated.
- Chinese and English UI.

## Standard install (recommended; upgrades don't need a rerun)

This is the preferred path for most users. The plugin is a standard dsh package:

- `cordis.patch.yml` doesn't modify the official `llm-pi-ai` adapter; it only inserts this plugin.
- The frontend registers through the official `settings.section` slot and shows as the Settings sidebar "Model Extensions" section.
- It doesn't modify any official dsh client bundle, so dsh upgrades don't require reinstalling or rerunning anything.

### Option 1: published npm package

```bash
dsh plugin --profile <profile> add @Kinsman4249/dsh-llm-pi-ai-headers
```

Replace `<profile>` with the target profile, restart DSH, and hard-refresh the browser.

### Option 2: install directly from Git (no clone needed)

```bash
# Most common: install the GitHub repo directly
dsh plugin --profile <profile> add github:Kinsman4249/dsh-llm-pi-ai-headers

# You can also use the full git URL
dsh plugin --profile <profile> add "git+https://github.com/Kinsman4249/dsh-llm-pi-ai-headers.git"

# You can also pick a tag / branch / commit
dsh plugin --profile <profile> add "github:Kinsman4249/dsh-llm-pi-ai-headers#<tag-or-branch>"
dsh plugin --profile <profile> add "git+https://github.com/Kinsman4249/dsh-llm-pi-ai-headers.git#main"
```

dsh uses pnpm internally, so any git dependency syntax pnpm supports works. Replace `<profile>` and `<tag-or-branch>`, then restart DSH and hard-refresh the browser.

### Option 3: install from a local repo

```bash
git clone https://github.com/Kinsman4249/dsh-llm-pi-ai-headers.git <path-to-repo>
cd <path-to-repo>

# Add this directory as a local package to the target profile
dsh plugin --profile <profile> add "file:."
```

Or add it manually to the profile:

```bash
pnpm add "file:<path-to-repo>" --dir ~/.dsh/profiles/<profile>
```

The default profile directory is `~/.dsh/profiles/<profile>`; replace it if your `DSH_HOME` differs.

After restarting dsh, the request-header editor appears under:

```text
Settings -> Model Extensions
```

### Migrating from the old install to the standard install (important)

If you used `node install.mjs` before, clean up the old manual patches first; otherwise the old `file:///.../src/llm-pi-ai.mjs` entry overrides the standard package:

```bash
# Run in the old directory; restores the frontend backup and removes the old cordis entries
node uninstall.mjs --purge

# Then reinstall the standard package
dsh plugin --profile <profile> add @Kinsman4249/dsh-llm-pi-ai-headers
# Or install locally:
dsh plugin --profile <profile> add "file:."
```

Or manually remove these two old entries from `~/.dsh/profiles/<profile>/cordis.patch.yml`:

```yaml
- id: llm-pi-ai
  disabled: true

- insert:
    - id: llm-pi-ai-compat
      name: 'file:///.../src/llm-pi-ai.mjs'
```

Remove them, restart dsh web, and you're done.

## Old install (offline patch; keep only for existing users)

The old `install.mjs` modifies the official `dsh-client-ui-settings-models/lib/client.js`. If a dsh upgrade overwrites that file, you need to rerun `node install.mjs`. New users should use the standard install above.

Requires Node.js 18+. Stop dsh web first (or ignore this; it takes effect on restart), then:

```bash
# Option 1: clone the repo and install directly
git clone https://github.com/Kinsman4249/dsh-llm-pi-ai-headers.git
cd dsh-llm-pi-ai-headers
node install.mjs

# Option 2: copy files to the target machine (no git)
# Copy the whole directory over, enter it, and run node install.mjs
```

The old install script automatically:

1. Locates the dsh data directory (default `~/.dsh`, override with `--home`) and writes the plugin file into its target profile's `src/llm-pi-ai.mjs`; the old script targets the `web` profile.
2. Merges that profile's `cordis.patch.yml`: disables the official `llm-pi-ai` and inserts the replacement plugin (idempotent, safe to rerun).
3. Locates the dsh client package (`dsh-client-ui-settings-models/lib/client.js`, resolved through profile symlinks) and applies the frontend patch (the first run backs up the original as `client.js.dsh-zen.bak`; rerun the script after a dsh upgrade to reapply the patch).

Note: the old install gives you a replacement-adapter implementation, so its behavior differs from the standard version (see "Features" above). New users shouldn't use it.

### Old install arguments

| Argument | Meaning |
|---|---|
| `--home <dir>` | dsh data directory, default `$HOME/.dsh` (Windows: `%USERPROFILE%\.dsh`) |
| `--client <file>` | Explicit frontend bundle path (use when auto-location fails) |
| `--skip-client` | Install only the server plugin, no frontend patch |
| `--client-only` | Apply only the frontend patch, no config changes (for testing) |

The `DSH_HOME` environment variable can also set the data directory.

## Usage

1. Restart DSH.
2. Hard-refresh the browser (Ctrl+F5).
3. Open Settings -> Model Extensions.
4. Pick a provider and add request headers, for example:

   | Key | Value |
   |---|---|
   | `User-Agent` | `opencode/1.18.18` |
   | `X-Custom` | `your-value` |

5. Key round-robin is enabled automatically. The main key you saved for that provider on the Models page automatically becomes slot 1 in the pool; you don't need to paste it again here. Just add extra keys, which queue after the main key. The header defaults to `Authorization`. Custom request headers and key rotation don't interfere with each other.
6. To adjust retry behavior, change the mode and count in the "Retry policy" section below, check retryable error codes with the Chinese labels (or add custom codes), and adjust backoff parameters (default limited mode with 2 retries; one-click restore defaults).
7. Save.

Cloudflare Access tunnel providers need no token entry here: the plugin derives the hostname from each provider's `baseURL`, reads `~/.cloudflared/<hostname>-*-token`, and signs in automatically on a challenge. See "Automatic Cloudflare Access sign-in".

Header merge order: official `attributionHeaders` (identity headers) -> `Authorization` -> `headers` (written by settings.yaml / UI and sent as the official stack sends them; `user-agent` is filtered there) -> this plugin's `transformHeaders` restores `user-agent` and injects the rotated key (final override). When the turn lands on the main key, the plugin doesn't rewrite the auth header; the official adapter reads the credential store by `apiKeyEnv`.

### Key round-robin (main key joins the pool automatically)

As soon as a provider has a main key configured on the Models page (`apiKeyEnv`), it's already in rotation mode - slot 1 is that main key. Keys added on the Extensions page queue after it:

```yaml
# Equivalent settings.yaml form (also configurable through the UI)
llm-pi-ai:
  providers:
    my-provider:
      apiKeyEnv: MY_PROVIDER_API_KEY   # main key saved on Models = pool slot 1
      keyPool:
        headerName: Authorization      # header to inject, default Authorization
        keys:                          # extra keys, queued after the main key
          - "sk-key-bbb-second"
          - "sk-key-ccc-third"
```

Request order: request 1 -> main key (credential store), request 2 -> `sk-key-bbb`, request 3 -> `sk-key-ccc`, request 4 -> main key, and so on.

- The main key isn't written to disk: `settings.yaml` only holds the `apiKeyEnv` reference name, and the key itself stays in the credential store. When rotation lands on it, the plugin skips injection and uses the official auth path.
- To turn rotation off: uncheck and save; it writes `keyPool.enabled: false` (an explicit off switch, not a deleted config). Check it again to restore.
- Providers with only extra keys and no Models-page main key work too; the pool is just those keys.

### Quota exhaustion: auto-pause and auto-return

When the server returns a quota error like `429 {"code":"1310","message":"You have reached the weekly/monthly usage limit; your limit resets at 2026-09-09 21:15:14."}`:

1. The plugin classifies it as `QUOTA` (recognizing quota wording such as usage limit, quota, limit, balance, and the Chinese equivalents), not a temporary `RATE_LIMIT`.
2. That key is removed from rotation immediately; later requests rotate only among the remaining keys.
3. It parses the reset time from the message; when the time arrives, the key returns to the pool automatically, with no restart or manual action.
4. If the message has no reset time, the key cools down for a default 1 hour. If the reset time already passed (retrying an old error, for example), the key is available immediately.
5. When all keys are cooling down, the plugin still picks the earliest one to unfreeze and sends the request (better to try once than to fail the request silently).
6. If that key later succeeds, the cooldown and suspected-failure mark clear immediately (self-healing after a false call).

Warning: `keyPool.keys` is stored in plaintext in `~/.dsh/settings.yaml` (the official schema only sends `apiKeyEnv` through the credential service; unknown fields aren't redacted). Keep the main key on the Models page (credential store) and put only extra backup keys here. Make sure the file's access permissions are controlled.

### Key health (finding a bad key)

When a key fails (invalid credential / quota exhausted / rate limited), you don't have to guess:

- Server log: immediately logs a WARN with the redacted key and its index - `key #2 (Bearer...ab1f) on "my-provider" failed with INVALID_CREDENTIAL - check/replace this key`. Quota failures also say when the key will return automatically.
- UI health panel: under Model Extensions -> Key pool card, each key shows its call count / failure count / last error code. Suspected keys get a red outline and a Warning mark; keys waiting to return show `Cooling down until <time>`.
- Error code meanings: `INVALID_CREDENTIAL` = the key is invalid; `QUOTA` = quota exhausted (auto-cooling and timed return); `RATE_LIMIT` = rate limited (usually nothing to do).
- All failure sources are counted: thrown exceptions and pi-ai's in-stream `error` events (the usual way quota failures arrive) are both recorded.

The next request automatically moves to the next key, so one bad key usually just adds a little latency; the health panel tells you which one to replace. Main-key failures are also recorded, but its value never leaks - the panel only shows the "Models-page main key" label. After fixing or deleting an added key and saving, the stats reset automatically.

## Uninstall

### Standard install

```bash
dsh plugin --profile <profile> remove @Kinsman4249/dsh-llm-pi-ai-headers
```

The official `llm-pi-ai` adapter is never modified, so uninstalling restores the official behavior (`User-Agent` in `headers` goes back to being filtered and not injected).

### Old install

```bash
node uninstall.mjs              # restore frontend backup + restore cordis.patch.yml
node uninstall.mjs --purge      # also delete plugin files
```

## Why standard install upgrades don't need a rerun

The old version wrote the UI directly into the official `dsh-client-ui-settings-models` bundle; a dsh upgrade overwrote that bundle and the patch stopped working.

The new version makes the UI an independent client module:

- `dsh.client` tells dsh to load `lib/client.js` on the browser side.
- `lib/client.js` registers into the official `settings.section` slot and shows as the Settings sidebar "Model Extensions" section (order 11, between "Models" and "Plugins").
- The server reads and writes the same `llm-pi-ai` settings namespace through `/api/dsh-llm-pi-ai-headers` (loopback only).
- The server only wraps the official `PiAiAdapter`'s `streamSimple` and injects the `transformHeaders` hook; the official adapter itself isn't replaced.

So a dsh upgrade doesn't overwrite this plugin's frontend code or server injection point, and upgrades usually need no reinstall.

## Directory structure

```
dsh-llm-pi-ai-headers/
+-- icon.svg                # plugin icon
+-- package.json            # standard dsh plugin package declaration
+-- cordis.patch.yml        # inserts this plugin only; official adapter unchanged
+-- bootstrap.sh            # one-command macOS/Linux setup (portable cloudflared + plugin)
+-- bootstrap.ps1           # one-command Windows setup (portable cloudflared + plugin)
+-- lib/
|   +-- index.js            # package entry (reuses plugin/llm-pi-ai.mjs)
|   +-- client.js           # frontend "Model Extensions" section (Settings sidebar)
+-- plugin/
|   +-- llm-pi-ai.mjs       # server injector + settings bridge + ZTNA wiring (old install copies it too)
|   +-- cloudflare-ztna.mjs # challenge detection, token cookie, login, cloudflared resolution (old install copies it too)
+-- test-rotation.mjs       # key-pool and request-header tests
+-- test-cloudflare-ztna.mjs # ZTNA challenge/cookie/asset tests
+-- install.mjs             # old install script (kept for compatibility; new users don't use it)
+-- uninstall.mjs           # old uninstall script
+-- patches/                # old frontend patch snippets
```

## License

MIT

## Cloudflare Access tunnel provider

This fork keeps the official `llm-pi-ai` adapter and adds Cloudflare Access support for providers in the profile's `llm-pi-ai.providers` dictionary. The optional `cloudflareAccess` row selects the override provider (default `omlx-tunnel`) and its overrides. Explicit fields win; omitted fields derive `hostname`, `loginUrl`, and `tokenGlob` from that provider's `baseURL`, falling back to the legacy `omlx-tunnel` defaults when that provider has no `baseURL`. Other providers become known ZTNA only after an observed challenge: their `tokenGlob` and `loginUrl` derive from the challenged hostname, while `cookieName` and `cloudflaredPath` come from config. Plain providers are never treated as ZTNA. Keeping the provider in the dictionary lets both the official Models page and Model Extensions list it beside your other providers. The `llm-pi-ai/request-headers` listener handles the request path.

For the override provider, the plugin derives from `baseURL`:

- hostname: `new URL(baseURL).hostname` (for example, `https://<hostname>/v1` uses `<hostname>`)
- login URL: `https://<hostname>`
- token glob: `~/.cloudflared/<hostname>-*-token` (on Windows: `%USERPROFILE%\.cloudflared\<hostname>-*-token`)

When a known ZTNA provider has a valid Access token, the listener sends `Cookie: CF_Authorization=<jwt>` (or the configured `cookieName`) and sets `Accept-Encoding: identity` on that provider's requests. The token is never stored in configuration, and a renewed token is picked up on the next request. The route's API key resolves through the provider's `apiKeyEnv` credential reference.

An optional `cloudflareAccess` config row overrides the derived values. `enabled` defaults to `true`; `false` disables ZTNA handling. `cookieName` defaults to `CF_Authorization`; `acceptEncoding` defaults to `identity`; `originUrl` is for the tunnel check.

```yaml
cloudflareAccess:
  enabled: true
  provider: <provider-route>
  tokenGlob: "~/.cloudflared/<hostname>-*-token"
  cookieName: CF_Authorization
  loginUrl: https://<hostname>
  cloudflaredPath: <path-to-cloudflared>
```

When the row is omitted, the plugin uses the default override provider `omlx-tunnel` and derives from its `baseURL`; if that provider has no `baseURL`, it falls back to the legacy `omlx-tunnel` defaults. Set the override values to match your tunnel when present.

The listener sets `Accept-Encoding: identity` on tunnel requests by default. DSH's Node fetch transport asks for gzip/deflate, and a tunnel + upstream SSE path can terminate with a tool-rich request when compression is negotiated; identity encoding lets the request complete. `acceptEncoding` can be overridden in the plugin row config.

## Automatic Cloudflare Access sign-in

Cloudflare Access (ZTNA) sign-in is automatic and error-driven. It is derived from the override provider's `baseURL` and from observed challenges, so no provider name or endpoint is hardcoded, and plain OpenAI-compatible endpoints are never authenticated.

### Login flow

1. The optional `cloudflareAccess` row selects the override provider (default `omlx-tunnel`). Explicit fields win; omitted fields derive `hostname`, `loginUrl`, and `tokenGlob` from that provider's `baseURL`, falling back to legacy `omlx-tunnel` defaults when it has no `baseURL`. Other providers become known ZTNA only after an observed challenge: their `tokenGlob` and `loginUrl` derive from the challenged hostname, while `cookieName` and `cloudflaredPath` come from config. See "Cloudflare Access tunnel provider".
2. When a known ZTNA provider has a valid Access token file, the plugin reads the newest matching file, checks the JWT `exp` claim, and injects `Cookie: CF_Authorization=<jwt>` (or `<cookieName>=<jwt>`) plus `Accept-Encoding: identity` on that provider's requests. The token lasts about 24 hours; a renewed token is picked up on the next request.
3. A known ZTNA provider with a missing, expired, or invalid token gets an actionable error from `request-headers` and starts `cloudflared access login https://<hostname>` fire-and-forget. An unknown endpoint is learned from an observed challenge: the fetch wrapper inspects pi-ai responses in both redirect modes (a `302` `Location`, a `WWW-Authenticate` header, or a followed final URL at `cloudflareaccess.com/cdn-cgi/access/`), learns the provider and hostname, starts the login, and throws an actionable error. The failed request is not retried. One login runs per hostname at a time; repeated calls return `login-already-running` instead of opening duplicate browsers.
4. cloudflared opens the browser; you sign in through your identity provider; Cloudflare returns the application token to cloudflared, which writes `~/.cloudflared/<hostname>-<kid>-token`. No token copying.
5. After the sign-in finishes, the next request or refresh succeeds and injects the cookie. A brand-new ZTNA endpoint with no token file starts the sign-in on its first failed request.

Challenge markers (all Cloudflare-specific; plain endpoints never emit them):

- A `302` `Location` to `*.cloudflareaccess.com/cdn-cgi/access/` (for example `https://<team>.cloudflareaccess.com/cdn-cgi/access/login/<hostname>`).
- A `WWW-Authenticate` header starting with `Cloudflare-Access`.
- A final response URL at `cloudflareaccess.com/cdn-cgi/access/`.

Why a cookie and not OAuth Bearer: `Cookie: CF_Authorization` rides in a separate header from the provider's `Authorization: Bearer <key>`, so the edge cookie and origin API key coexist. The app's resource metadata lists only `cloudflared`; RFC 9728 OAuth is not implemented.

### Cordis service, bridge route, and pollmodels

- The plugin registers the optional Cordis service `llmPiAiHeadersCloudflare` with `ensureLogin({ baseURL })`, `detectChallenge`, `ztnaFromBaseURL`, and `cookieForHostname`. `ensureLogin` starts or joins the per-hostname login and returns promptly with `{ok, code, message}` (`login-started` or `login-already-running` on success). In-process plugins can use it to trigger the same sign-in.
- The loopback-only bridge route `POST /api/dsh-llm-pi-ai-headers/cloudflare-login` accepts JSON `{ "baseURL": "https://<hostname>/v1" }`; omit `baseURL` to use the configured `loginUrl`. Success returns HTTP 200 `{ok:true, value:{ok:true, code:"login-started"|"login-already-running", message}}`; failures return HTTP 200 `{ok:false, code, message}`. Malformed JSON is HTTP 400, non-loopback 403, and non-POST 405. It does not wait for the user to finish signing in, and it never exposes token values.
- pollmodels has an optional hook: when its provider fetch gets a Cloudflare Access challenge, it looks up the `llmPiAiHeadersCloudflare` service and calls `ensureLogin` for that endpoint. If this plugin is absent, pollmodels behaves exactly as before. There is no hard dependency.

### Models page limitation

The built-in Models page probe (`@deepseek-ai/dsh-client-ui-settings-models`) lives inside `app.asar` and cannot be patched through the bundle flow. It has no Cloudflare handling of its own, so its probe relies on the plugin's injected cookie already being valid. The automatic sign-in popup is driven by the plugin's own LLM request path and the optional pollmodels hook. The plugin does not patch `app.asar`.

### cloudflared resolution and auto-download

The plugin first searches installed cloudflared binaries: macOS app bundle, `/opt/homebrew`, `/usr/local`, `/usr/bin`, and `~/.local/bin/cloudflared`; Linux `/usr/local`, `/usr/bin`, `/snap`, and `~/.local/bin/cloudflared`; Windows `%USERPROFILE%\.local\bin\cloudflared.exe` and Program Files paths; plus PATH or `where`. If none is found, it downloads the pinned `2026.12.2` release from the official Cloudflare GitHub releases (`https://github.com/cloudflare/cloudflared/releases/download/2026.12.2/<asset>`), verifies SHA-256 against the digest pinned below, aborts on a mismatch, and caches the verified binary in `~/.dsh/cache/cloudflared/2026.12.2/` with a `.verified` marker. The bootstrap scripts install portable cloudflared under `~/.local/bin`; the runtime auto-download remains a fallback if cloudflared is missing later.

Cloudflare publishes no release checksums file ([cloudflare/cloudflared issue #1617](https://github.com/cloudflare/cloudflared/issues/1617)), so the plugin author pins the SHA-256 digest for each asset. Download only the raw binaries or the darwin `.tgz`; never the `.deb`, `.rpm`, or `.msi` installers.

| Platform / arch | Asset | SHA-256 |
|---|---|---|
| darwin arm64 | `cloudflared-darwin-arm64.tgz` | `9a01239dc2fbdb1af4b7ea7230db612069ae2e6a2ca4466ee70e18b04b7156e3` |
| darwin amd64 | `cloudflared-darwin-amd64.tgz` | `f64432dc7b116f78f70853900cc2bb2fd8bc2d9b38acd704b23dcdce2cacfa97` |
| linux amd64 | `cloudflared-linux-amd64` | `758796d8fdea3c095a6899865e50a7a80b99d12d63a6e0e881ac14dcb1da51c2` |
| linux arm64 | `cloudflared-linux-arm64` | `4dcab96c353485a9b7f3919c2762f2875560553469460c821a696b6f16e2d947` |
| linux arm | `cloudflared-linux-arm` | `e175a36a85d351d0eb2078bd1f7b7b1ce65330644ab85ce30849244f4eb60010` |
| linux 386 | `cloudflared-linux-386` | `ebd67ce26bd6853563b4c1d54ab08f9a48dae125a5de07fd3274c9e1dccc85a2` |
| windows amd64 | `cloudflared-windows-amd64.exe` | `6957105acaf646bd45a85f651057bde93738a7124dc41d6324f8abfe530a7264` |
| windows 386 | `cloudflared-windows-386.exe` | `017709a6d7e6bebb1e6691a0e856002a78ba1431531a31495ce85a04c69305b1` |

### Security and malware review

- No token or API key belongs in package files. The bridge routes are loopback-only and never expose token values.
- Before running code from a new npm, git, or other downloaded version, check the code for malware: review newly added code for unexpected network calls, credential logging, or process execution. Apply the same review before first running any auto-downloaded cloudflared binary. The pinned SHA-256 check aborts on a mismatch before install.
- The bootstrap scripts download only from the official Cloudflare GitHub releases, verify the pinned SHA-256, install only under your home directory, and need no admin rights or system-wide changes.

### Verification status

Verified on macOS with DSH 0.4.0-rc.1 and covered by unit tests; Windows and Linux live runs have not been verified yet.

## Cloudflare tunnel check

Model Extensions now shows a "Cloudflare tunnel check" card listing the active settings: enabled flag, provider route, tunnel origin (the provider's `baseURL`), token file, cookie header, Accept-Encoding, login URL, and origin probe. The **Check Cloudflare tunnel** button calls a loopback-only bridge route and reports:

- whether cloudflared is installed (macOS app bundle, user-local bin, Homebrew/system paths, or PATH; equivalent standard paths on Linux and Windows), plus its version when available;
- whether the macOS launch agent `com.cloudflare.cloudflared` is running (macOS only; skipped elsewhere);
- the tunnel HA connection count from `127.0.0.1:20241-20245`;
- whether the newest Access token file is valid or expired;
- whether the local origin probe answers HTTP 200 or 401.

When a check fails, the card gives next steps: install the official cloudflared client from https://github.com/cloudflare/cloudflared/releases (or brew install cloudflared), load/restart the launch agent, run `cloudflared access login <loginUrl>`, or check your tunnel origin URL. Optional config keys `originUrl` and `cloudflaredPath` override the probe URL and binary location.

For the tunnel provider, the Custom request headers section also displays a note that the built-in `Cookie: CF_Authorization` and `Accept-Encoding: identity` headers are injected automatically per request and are not listed there; that list only holds extra provider headers.
