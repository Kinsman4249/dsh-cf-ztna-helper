# dsh-cf-ztna-helper

Cloudflare Access (ZTNA) sign-in and request-header tools for DeepSeek Harness.

`dsh-cf-ztna-helper` makes DeepSeek Harness work smoothly with LLM endpoints protected by Cloudflare Access. It detects Access challenges, injects the right `CF_Authorization` cookie, opens the `cloudflared` browser sign-in automatically, and keeps the official `llm-pi-ai` adapter intact. It also restores custom `User-Agent` headers, rotates multiple API keys round-robin, and exposes per-provider retry policy controls.

Package: `@Kinsman4249/dsh-cf-ztna-helper`. Upstream fork source: [xsluck/dsh-llm-pi-ai-headers](https://github.com/xsluck/dsh-llm-pi-ai-headers). Repository: [Kinsman4249/dsh-llm-pi-ai-headers](https://github.com/Kinsman4249/dsh-llm-pi-ai-headers).

## Why you will like it

- **Zero token copying.** Sign in through Cloudflare once; the plugin reads the newest token file on every request, checks expiry, and renews sign-in automatically.
- **Works where it matters.** Automatic sign-in covers normal LLM requests, the Models page "Fetch available models" probe, and the optional pollmodels hook.
- **Safe by default.** Plain OpenAI-compatible endpoints are never treated as ZTNA. No token or API key is stored in package files or configuration.
- **Official adapter stays intact.** Stream parsing, reasoning pass-back, tool calls, context windows, and retries remain the official `llm-pi-ai` implementation.
- **No `app.asar` patching.** The plugin uses standard DSH extension points and a loopback-only bridge.
- **Cross-platform cloudflared.** Windows, macOS, and Linux binaries are downloaded automatically when missing, with pinned SHA-256 verification.
- **More than ZTNA.** Restore custom request headers, rotate multiple API keys, and edit per-provider retry policy from Settings.

## Quick start

Install the portable cloudflared binary and add this plugin to the current DeepSeek Harness profile with one command.

macOS / Linux:

```bash
curl -fsSL https://raw.githubusercontent.com/Kinsman4249/dsh-llm-pi-ai-headers/main/bootstrap.sh | sh
```

Windows PowerShell:

```powershell
irm https://raw.githubusercontent.com/Kinsman4249/dsh-llm-pi-ai-headers/main/bootstrap.ps1 | iex
```

The bootstrap scripts are the source of truth. Both scripts:

1. Detect the OS and architecture and select the pinned portable cloudflared `2026.12.2` asset from the official Cloudflare GitHub releases.
2. Download over HTTPS and verify the pinned SHA-256 digest. Cloudflare publishes no release checksums file, so the plugin author pins each asset digest. A mismatch aborts before install.
3. Install cloudflared under your home directory: `~/.local/bin/cloudflared` on macOS/Linux, `%USERPROFILE%\.local\bin\cloudflared.exe` on Windows. No sudo, no admin rights, no system-wide changes.
4. Find the current DSH profile. `DSH_PROFILE` wins; otherwise `desktop` if present, else `web`. `DSH_HOME` defaults to `~/.dsh` (`%USERPROFILE%\.dsh` on Windows).
5. Add the plugin with `dsh plugin --profile PROFILE add github:Kinsman4249/dsh-llm-pi-ai-headers`.
6. Print next steps. Rerunning is idempotent: it refreshes cloudflared and re-adds the plugin.

The scripts use `dsh` on PATH. A stock macOS app install does not put `dsh` on PATH, so `bootstrap.sh` also checks `/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh` and the user Applications path. On Linux it also checks `~/.local/bin/dsh` and `/usr/local/bin/dsh`. On Windows, install the DSH command so `dsh` is on PATH. Override with `DSH_CLI`, `DSH_PROFILE`, or `DSH_HOME`. `DSH_DRY_RUN=1` prints planned steps without downloading, installing, or changing the profile.

For a dry run:

```bash
curl -fsSL https://raw.githubusercontent.com/Kinsman4249/dsh-llm-pi-ai-headers/main/bootstrap.sh | DSH_DRY_RUN=1 sh
```

```powershell
$env:DSH_DRY_RUN = '1'; irm https://raw.githubusercontent.com/Kinsman4249/dsh-llm-pi-ai-headers/main/bootstrap.ps1 | iex
```

After it finishes, restart DSH and hard-refresh the browser. The Cloudflare Access sign-in opens automatically on the first challenged request, including the Models page "Fetch available models" probe.

## Does cloudflared need to be cloned from the repo?

No. No cloudflared binary is bundled in this repository or cloned from it as part of setup.

The plugin downloads cloudflared automatically for supported Windows, macOS, and Linux platforms when no installed binary is found. The runtime resolution order is:

1. Search installed binaries: `cloudflaredPath` override, macOS app bundle, `/opt/homebrew`, `/usr/local`, `/usr/bin`, `~/.local/bin/cloudflared`, Linux `/snap/bin/cloudflared`, Windows Program Files paths, and PATH (`command -v` or `where`).
2. If none is found, download the pinned `2026.12.2` asset from the official Cloudflare GitHub releases over HTTPS.
3. Verify the SHA-256 digest before installing. Cloudflare publishes no release checksums file, so the digests are pinned in the plugin.
4. Cache the verified binary in `~/.dsh/cache/cloudflared/2026.12.2/` with a `.verified` marker.

Supported runtime auto-download targets:

| Platform / architecture | Asset | SHA-256 |
|---|---|---|
| macOS arm64 | `cloudflared-darwin-arm64.tgz` | `9a01239dc2fbdb1af4b7ea7230db612069ae2e6a2ca4466ee70e18b04b7156e3` |
| macOS amd64 | `cloudflared-darwin-amd64.tgz` | `f64432dc7b116f78f70853900cc2bb2fd8bc2d9b38acd704b23dcdce2cacfa97` |
| Linux amd64 | `cloudflared-linux-amd64` | `758796d8fdea3c095a6899865e50a7a80b99d12d63a6e0e881ac14dcb1da51c2` |
| Linux arm64 | `cloudflared-linux-arm64` | `4dcab96c353485a9b7f3919c2762f2875560553469460c821a696b6f16e2d947` |
| Linux arm | `cloudflared-linux-arm` | `e175a36a85d351d0eb2078bd1f7b7b1ce65330644ab85ce30849244f4eb60010` |
| Linux 386 | `cloudflared-linux-386` | `ebd67ce26bd6853563b4c1d54ab08f9a48dae125a5de07fd3274c9e1dccc85a2` |
| Windows amd64 | `cloudflared-windows-amd64.exe` | `6957105acaf646bd45a85f651057bde93738a7124dc41d6324f8abfe530a7264` |
| Windows 386 | `cloudflared-windows-386.exe` | `017709a6d7e6bebb1e6691a0e856002a78ba1431531a31495ce85a04c69305b1` |

The bootstrap scripts also install a portable cloudflared under `~/.local/bin` on macOS/Linux or `%USERPROFILE%\.local\bin` on Windows. The runtime auto-download remains a fallback if cloudflared is missing later.

When the plugin uses the cached binary, user-facing errors and manual fallback commands name the full cached path because the cache is not on PATH. If the platform is unsupported or the download fails, the error tells you to install cloudflared or set `cloudflareAccess.cloudflaredPath`.

## Install options

### Published npm package

```bash
dsh plugin --profile PROFILE add @Kinsman4249/dsh-cf-ztna-helper
```

Replace `PROFILE` with the target profile, restart DSH, and hard-refresh the browser.

### Install from Git

```bash
dsh plugin --profile PROFILE add github:Kinsman4249/dsh-llm-pi-ai-headers
```

You can also use the full Git URL or pick a tag, branch, or commit:

```bash
dsh plugin --profile PROFILE add "git+https://github.com/Kinsman4249/dsh-llm-pi-ai-headers.git"
dsh plugin --profile PROFILE add "github:Kinsman4249/dsh-llm-pi-ai-headers#TAG_OR_BRANCH"
dsh plugin --profile PROFILE add "git+https://github.com/Kinsman4249/dsh-llm-pi-ai-headers.git#main"
```

### Install from a local clone

```bash
git clone https://github.com/Kinsman4249/dsh-llm-pi-ai-headers.git PATH_TO_REPO
cd PATH_TO_REPO
dsh plugin --profile PROFILE add "file:."
```

Or add it manually:

```bash
pnpm add "file:PATH_TO_REPO" --dir ~/.dsh/profiles/PROFILE
```

The legacy patch-based `install.mjs` and `uninstall.mjs` scripts remain for older setups. New users should use the standard DSH plugin flow.

## Cloudflare Access setup

Keep your tunnel provider inside the profile's `llm-pi-ai.providers` dictionary so both the official Models page and the Model Extensions section list it.

```yaml
- id: llm-pi-ai
  name: '@deepseek-ai/dsh-llm-pi-ai'
  config:
    providers:
      my-tunnel:
        displayName: My Tunnel
        api: openai-completions
        baseURL: https://HOSTNAME/v1
        apiKeyEnv: OMLX_API_KEY
        models: []
```

The optional `cloudflareAccess` row on the plugin config selects the override provider and overrides the derived values:

```yaml
cloudflareAccess:
  enabled: true
  provider: my-tunnel
  tokenGlob: "~/.cloudflared/HOSTNAME-*-token"
  cookieName: CF_Authorization
  loginUrl: https://HOSTNAME
  cloudflaredPath: /path/to/cloudflared
  acceptEncoding: identity
  originUrl: http://127.0.0.1:8000/v1/models
```

Explicit fields win. When `provider` is omitted, the plugin dynamically selects the first configured provider whose `baseURL` matches an Access token file or a learned challenge; that provider becomes the tunnel provider for request headers and model discovery. The Model Extensions tunnel card follows the provider selected in its dropdown, so checking the `test` provider probes the `test` provider's tunnel rather than a hardcoded route. Omitted hostname, login URL, and token glob derive from the selected provider's `baseURL`. Other providers become known ZTNA only after an observed challenge; their token glob and login URL derive from the challenged hostname, while `cookieName` and `cloudflaredPath` come from config. Plain providers are never treated as ZTNA.

For the override provider, the plugin derives:

- hostname: `new URL(baseURL).hostname`
- login URL: `https://HOSTNAME`
- token glob: `~/.cloudflared/HOSTNAME-*-token` (Windows: `%USERPROFILE%\.cloudflared\HOSTNAME-*-token`)

### Automatic sign-in flow

1. When a known ZTNA provider has a valid Access token file, the plugin reads the newest matching file, checks the JWT `exp` claim, and injects `Cookie: CF_Authorization=JWT` (or `COOKIE_NAME=JWT`) plus `Accept-Encoding: identity`. A renewed token is picked up on the next request.
2. A known ZTNA provider with a missing, expired, or invalid token gets an actionable error and starts `cloudflared access login https://HOSTNAME` fire-and-forget.
3. An unknown endpoint is learned from an observed challenge: the fetch wrapper inspects pi-ai responses in both redirect modes, learns the provider and hostname, starts the login, and throws an actionable error. The failed request is not retried.
4. One login runs per hostname at a time. Repeated calls return `login-already-running` instead of opening duplicate browsers.
5. cloudflared opens the browser. You sign in through your identity provider. Cloudflare returns the application token to cloudflared, which writes `~/.cloudflared/HOSTNAME-KID-token`. No token copying.
6. After sign-in finishes, the next request or refresh succeeds and injects the cookie.

Challenge markers are Cloudflare-specific:

- A `302` `Location` to `*.cloudflareaccess.com/cdn-cgi/access/`.
- A `WWW-Authenticate` header starting with `Cloudflare-Access`.
- A final response URL at `cloudflareaccess.com/cdn-cgi/access/`.

Why a cookie and not OAuth Bearer: `Cookie: CF_Authorization` rides separately from the provider's `Authorization: Bearer KEY`, so the edge cookie and origin API key coexist. The app's resource metadata lists only `cloudflared`; RFC 9728 OAuth is not implemented.

### Models page probe

The built-in Models page probe lives inside `app.asar` and cannot be patched through the bundle flow. The plugin does not patch `app.asar`. Instead, it wraps the server-side `ctx.llm.discoverModels` method for the `llm-pi-ai` namespace:

- A known ZTNA endpoint gets the newest Access cookie and `Accept-Encoding: identity`, then its JSON model listing is parsed normally.
- A missing, expired, or invalid token starts browser sign-in and returns an actionable error naming the hostname, sign-in state, and manual login command instead of `did not answer with JSON`.
- When cloudflared was auto-downloaded, the error names the downloaded binary path and the manual command uses that path.
- An unknown endpoint that answers with a Cloudflare Access challenge is learned and gets the same sign-in flow; the next fetch uses the cookie.
- A non-JSON HTML reply reports HTTP status and content type with the Access sign-in hint.
- Plain endpoints and other settings namespaces keep the official discovery behavior.

On Linux, cloudflared opens the browser through `xdg-open`, which honors `BROWSER`. If `BROWSER` names a missing command, the plugin repairs it for the cloudflared child from installed browser candidates (`brave`, `chromium`, `google-chrome`, `firefox`, and related names) and reports the change.

### Cordis service, bridge route, and pollmodels

- The plugin registers the optional Cordis service `llmPiAiHeadersCloudflare` with `ensureLogin({ baseURL })`, `detectChallenge`, `ztnaFromBaseURL`, and `cookieForHostname`. `ensureLogin` starts or joins the per-hostname login and returns promptly with `{ ok, code, message }`, plus optional `binary`, `binarySource`, and `browserNote` details. In-process plugins can use it to trigger the same sign-in.
- The loopback-only bridge route `POST /api/dsh-cf-ztna-helper/cloudflare-login` accepts JSON `{ "baseURL": "https://HOSTNAME/v1" }`; omit `baseURL` to use the configured login URL. Success returns HTTP 200 `{ ok: true, value: { ok: true, code: "login-started" | "login-already-running", message } }`; failures return HTTP 200 `{ ok: false, code, message }`. Malformed JSON is HTTP 400, non-loopback 403, and non-POST 405. It does not wait for sign-in to finish and never exposes token values.
- pollmodels has an optional hook: when its provider fetch gets a Cloudflare Access challenge, it looks up `llmPiAiHeadersCloudflare` and calls `ensureLogin` for that endpoint. If this plugin is absent, pollmodels behaves exactly as before. There is no hard dependency.

## Model Extensions

The Settings sidebar "Model Extensions" section, between "Models" and "Plugins", edits the official `llm-pi-ai` settings namespace without replacing the official adapter.

- **Custom request headers.** Add per-provider headers such as `User-Agent: opencode/1.18.18` for OpenCode Zen. The official adapter filters `user-agent` as a reserved attribution header, so the plugin restores it in the lower pi-ai `transformHeaders` hook after all headers are merged.
- **Key round-robin.** Configure multiple API keys for one provider. Each request picks the next key and injects it into the chosen header, default `Authorization`. The Models page main key (`apiKeyEnv`) automatically becomes slot 1; extra keys queue after it.
- **Per-provider retry policy.** Edit the official `retryPolicy` fields: mode, max retries, retryable error codes, backoff, initial delay, max delay, and jitter ratio, with one-click restore to defaults.
- **Key health.** The key pool card shows call count, failure count, last error code, suspected keys, and cooldown timers. Quota failures cool the key down and return it automatically when the reset time arrives.
- **Cloudflare tunnel check.** The card follows the provider selected in the dropdown and lists enabled flag, provider route, tunnel origin, derived tunnel endpoint, token file, cookie header, Accept-Encoding, login URL, and optional local origin probe. The Check Cloudflare tunnel button probes that selected provider's tunnel endpoint with the Access cookie and reports installed or verified cached cloudflared status, macOS launch agent status (skipped off macOS), tunnel HA connections when applicable, Access token validity, and local origin health only when `originUrl` is explicitly configured.

Key pool example:

```yaml
providers:
  my-provider:
    apiKeyEnv: MY_PROVIDER_API_KEY
    keyPool:
      headerName: Authorization
      keys:
        - Bearer SECONDARY_KEY
```

Keep the main key on the Models page (credential store) and put only backup keys in `keyPool.keys`. `keyPool.keys` is stored in plaintext in `~/.dsh/settings.yaml`; protect that file.

## Security and pinning

- No token or API key belongs in package files. The bridge routes are loopback-only and never expose token values.
- Before running code from a new npm, Git, or downloaded version, review newly added code for unexpected network calls, credential logging, or process execution. Apply the same review before first running any auto-downloaded cloudflared binary.
- The bootstrap scripts download only official Cloudflare GitHub release assets, verify the pinned SHA-256, install only under your home directory, and need no admin rights.
- Cloudflare publishes no release checksums file. See [cloudflare/cloudflared issue #1617](https://github.com/cloudflare/cloudflared/issues/1617). The pinned digests above are the integrity check.
- The upstream fork [xsluck/dsh-llm-pi-ai-headers](https://github.com/xsluck/dsh-llm-pi-ai-headers) is pinned at package version `0.6.0`. Local fork changes are listed in [CHANGELOG.md](CHANGELOG.md) and handoff notes.

## Compatibility

Tested DeepSeek Harness versions and the release or branch to use:

| DSH version | Release or branch | Verification notes |
|---|---|---|
| `0.4.0-rc.1` | `main`, release `v0.11.0` (fork package `0.8.0`; upstream pin `0.6.0`) | DSH 0.4.0-rc.1 testing: macOS live verification plus unit tests; Windows/Linux live runs not yet verified |

## Troubleshooting

- **A model listing says `did not answer with JSON` on a Cloudflare endpoint.** Update the plugin so the Models page discovery wrapper is loaded, restart DSH, and retry Fetch available models. You should see a Cloudflare Access sign-in error instead.
- **`cloudflared` is not found in your shell.** The plugin may be using its verified cache binary. The error message and manual fallback command include the full cached path. Add `~/.dsh/cache/cloudflared/2026.12.2` to PATH or run the bootstrap script to install cloudflared under `~/.local/bin`.
- **The browser does not open on Linux.** Check `BROWSER` and install a browser such as Brave, Chromium, Google Chrome, or Firefox. The plugin repairs an invalid `BROWSER` for the cloudflared child and reports the note in the error.
- **The gateway answers `401` after Cloudflare sign-in succeeds.** Cloudflare Access only gates the edge. Supply the origin API key in the provider configuration or the Models page discovery form.
- **The tunnel check reports cloudflared missing.** The check counts both installed binaries and the verified cache at `~/.dsh/cache/cloudflared/2026.12.2/cloudflared`. If neither exists, install the official cloudflared client from [cloudflare/cloudflared releases](https://github.com/cloudflare/cloudflared/releases), or `brew install cloudflared` on macOS, then load or restart the launch agent `com.cloudflare.cloudflared`.

## License and attribution

MIT. Forked from [xsluck/dsh-llm-pi-ai-headers](https://github.com/xsluck/dsh-llm-pi-ai-headers) and maintained by Kinsman4249.
