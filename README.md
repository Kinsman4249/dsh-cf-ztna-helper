# Cloudflare ZTNA Helper

Connect DeepSeek Harness to Cloudflare Access protected `/v1/` endpoints without token copying or manual header setup.

Cloudflare ZTNA Helper (`@Kinsman4249/dsh-cf-ztna-helper`) detects Cloudflare Access challenges, injects `CF_Authorization`, starts cloudflared sign-in in a plugin-owned isolated browser profile, and refreshes tokens in the background. Model Extensions also has a local sign-out card that removes Access tokens and the isolated browser profile. It also handles model discovery, custom request headers, key rotation, and per-provider retry policy while keeping the official `llm-pi-ai` adapter intact.

Repository: [Kinsman4249/dsh-cf-ztna-helper](https://github.com/Kinsman4249/dsh-cf-ztna-helper). Package: `@Kinsman4249/dsh-cf-ztna-helper`.

## Connect in three steps

1. Install the plugin and cloudflared with the one-command bootstrap, the Windows self-extracting installer, or `dsh plugin add`. Restart DSH and hard-refresh the browser.
2. Open Settings -> Model Extensions. With no providers configured, the plugin shows the first-ZTNA onboarding card.
3. Paste your protected `/v1/` base URL, click Check endpoint, finish sign-in in the plugin's isolated sign-in window if prompted, then add the custom provider on the Models page with the same URL and API key. Requests now carry the Access cookie automatically.

## Why you will like it

- **Easy first connection.** The Model Extensions onboarding card checks your `/v1/` endpoint, starts isolated sign-in when needed, and tells you when it is ready.
- **One-command setup.** The bootstrap scripts and Windows self-extracting installer handle cloudflared and plugin installation for you.
- **Zero token copying.** Sign in through Cloudflare once; the plugin reads the newest token file on every request, checks expiry, and renews sign-in automatically.
- **Isolated sign-in opens automatically.** The first challenge opens the cloudflared login URL in a plugin-owned browser profile, with a working cached binary path when cloudflared is not on PATH. The normal browser is not used for plugin sign-in.
- **Sign out on this computer.** Model Extensions can cancel plugin sign-ins, close the isolated sign-in window, remove local Cloudflare Access app/org tokens and companions, and delete the isolated browser profile.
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
curl -fsSL https://raw.githubusercontent.com/Kinsman4249/dsh-cf-ztna-helper/main/bootstrap.sh | sh
```

Windows PowerShell:

```powershell
irm https://raw.githubusercontent.com/Kinsman4249/dsh-cf-ztna-helper/main/bootstrap.ps1 | iex
```

The bootstrap scripts are the source of truth. Both scripts:

1. Detect the OS and architecture and select the pinned portable cloudflared `2026.12.2` asset from the official Cloudflare GitHub releases.
2. Download over HTTPS and verify the pinned SHA-256 digest. Cloudflare publishes no release checksums file, so the plugin author pins each asset digest. A mismatch aborts before install.
3. Install cloudflared under your home directory: `~/.local/bin/cloudflared` on macOS/Linux, `%USERPROFILE%\.local\bin\cloudflared.exe` on Windows. No sudo, no admin rights, no system-wide changes.
4. Find the current DSH profile. `DSH_PROFILE` wins; otherwise `desktop` if present, else `web`. `DSH_HOME` defaults to `~/.dsh` (`%USERPROFILE%\.dsh` on Windows).
5. Add the plugin with `dsh plugin --profile PROFILE add github:Kinsman4249/dsh-cf-ztna-helper`.
6. Print next steps. Rerunning is idempotent: it refreshes cloudflared and re-adds the plugin.

The scripts use `dsh` on PATH. A stock macOS app install does not put `dsh` on PATH, so `bootstrap.sh` also checks `/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh` and the user Applications path. On Linux it also checks `~/.local/bin/dsh` and `/usr/local/bin/dsh`. On Windows, install the DSH command so `dsh` is on PATH. Override with `DSH_CLI`, `DSH_PROFILE`, or `DSH_HOME`. `DSH_DRY_RUN=1` prints planned steps without downloading, installing, or changing the profile.

For a dry run:

```bash
curl -fsSL https://raw.githubusercontent.com/Kinsman4249/dsh-cf-ztna-helper/main/bootstrap.sh | DSH_DRY_RUN=1 sh
```

```powershell
$env:DSH_DRY_RUN = '1'; irm https://raw.githubusercontent.com/Kinsman4249/dsh-cf-ztna-helper/main/bootstrap.ps1 | iex
```

### Windows self-extracting installer

[GitHub Releases](https://github.com/Kinsman4249/dsh-cf-ztna-helper/releases) also include Windows self-extracting installers for x64 and x86 (`dsh-cf-ztna-helper-windows-x64-setup.exe` and `dsh-cf-ztna-helper-windows-x86-setup.exe`). They:

- Run as the current user without admin rights. Launching the installer as administrator is optional if you want an elevated run.
- Look for an existing DeepSeek Harness installation and cloudflared first. A DeepSeek Harness installation counts only when the `dsh` CLI or `DeepSeek Harness.exe` is present; a leftover `%USERPROFILE%\.dsh` data folder or an empty install directory after uninstalling DeepSeek Harness does not count.
- If DeepSeek Harness is missing, offer to download and run the official Windows installer from [download.deepseek.com](https://download.deepseek.com/desktop/dsh-latest-windows-x64.exe) silently (`/S`), so it auto-closes without launching DeepSeek Harness. If that installer needs elevation, the setup script asks before retrying with RunAs. Setup initializes the desktop profile itself before registering the plugin, so there is no first-launch window to close.
- Pin the DeepSeek Harness installer to the tested `0.4.0-rc.2` Windows x64 build by checking SHA-512 `52b4da23b4df0077a72bcf1ca2f7f6228c55bc58c59e47db7a84ae1508de1a6fb4103853ef959a96660f68f0e3b7bf1a7cc332106f3ba89fcc64717ee736d154` before running it. If the official latest installer changes, setup refuses to run an untested version until the pin is reviewed and updated.
- If cloudflared is missing, offer to install the bundled, SHA-256-verified cloudflared executable (pinned cloudflared `2026.12.2`) under `%LOCALAPPDATA%\Programs\dsh-cf-ztna-helper` and add that directory to the user PATH, so no admin rights are needed.
- Install the plugin package into the selected DSH profile with `dsh plugin --profile PROFILE add file:INSTALL_DIR` when the `dsh` command and profile exist; setup verifies that `lib/`, `locale/`, `plugin/`, and `patches/` are present before and after the install.
- Register a per-user Control Panel uninstall entry named `Cloudflare ZTNA Helper`; uninstalling removes the AppData install directory, its registry keys, the install directory from the user PATH, and the plugin from the DSH profile when `dsh` is available.

After it finishes, open or restart DSH and hard-refresh the browser. The Cloudflare Access sign-in opens automatically on the first challenged request, including the Models page "Fetch available models" probe.

## Does cloudflared need to be cloned from the repo?

No. No cloudflared binary is cloned from this repository as part of setup. The Windows self-extracting installer bundles the verified Windows cloudflared executable; the source archives do not contain a cloudflared binary.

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
dsh plugin --profile PROFILE add github:Kinsman4249/dsh-cf-ztna-helper
```

You can also use the full Git URL or pick a tag, branch, or commit:

```bash
dsh plugin --profile PROFILE add "git+https://github.com/Kinsman4249/dsh-cf-ztna-helper.git"
dsh plugin --profile PROFILE add "github:Kinsman4249/dsh-cf-ztna-helper#TAG_OR_BRANCH"
dsh plugin --profile PROFILE add "git+https://github.com/Kinsman4249/dsh-cf-ztna-helper.git#main"
```

### Install from a local clone

```bash
git clone https://github.com/Kinsman4249/dsh-cf-ztna-helper.git PATH_TO_REPO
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
        apiKeyEnv: MY_PROVIDER_API_KEY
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
2. A known ZTNA provider with a missing, expired, or invalid token gets an actionable error. Explicit user inference or an explicit model refresh starts `cloudflared access login https://HOSTNAME` fire-and-forget. The plugin launches cloudflared with a PATH that contains no browser launcher, captures the login URL cloudflared prints, and opens that URL in the isolated browser profile.
3. Background triggers (DSH startup, scheduled pollmodels polls, inherited catalog discovery, and auxiliary model requests such as session titles or compaction) do not open a browser window by themselves. They show a DSH question card in an idle root session when available; otherwise they record a notice in the Model Extensions Cloudflare card. The browser opens only after the user confirms, and a declined prompt is not repeated for 15 minutes.
4. An unknown endpoint is learned from an observed challenge: the fetch wrapper inspects pi-ai responses in both redirect modes, learns the provider and hostname, and throws an actionable error. Ordinary user inference starts the login directly; auxiliary requests use the confirmation prompt. The failed request is not retried.
5. One login runs per hostname at a time. Repeated calls return `login-already-running` instead of opening duplicate windows. Pending prompts also coalesce per hostname.
6. cloudflared does not open the default browser. The plugin waits up to 20 seconds for the printed login URL and opens it in the isolated browser profile. You sign in through your identity provider. Cloudflare returns the application token to cloudflared, which writes `~/.cloudflared/HOSTNAME-KID-token`. No token copying.
7. When cloudflared login finishes for any reason (success, failure, timeout, or cancellation), the plugin closes the tracked isolated browser window. The profile remains on disk until local sign-out. The next request or refresh succeeds and injects the cookie.

Supported isolated sign-in browsers:

- Windows: Microsoft Edge (first), Google Chrome, Mozilla Firefox. Standard install paths under Program Files, Program Files (x86), and LOCALAPPDATA are checked, plus PATH lookup.
- macOS: Google Chrome, Microsoft Edge, Brave, Mozilla Firefox. `/Applications` paths and PATH lookup are checked. Safari-only macOS is unsupported for isolated sign-in.
- Linux: Google Chrome, Chromium, Microsoft Edge, Brave, Mozilla Firefox, found through PATH lookup.

If no supported browser is found, sign-in returns `no-isolated-browser` without spawning cloudflared and without falling back to the default browser. If the login URL does not appear within 20 seconds, the plugin stops cloudflared and returns `login-url-timeout`. If the isolated browser fails to launch, the plugin stops cloudflared and returns `browser-launch-error`.

### Isolated browser profile and local sign-out

The isolated profile is plugin-owned and separate from normal browser profiles:

- Profile root: `~/.dsh/cache/dsh-cf-ztna-helper/signin-browser/` (Windows: `%USERPROFILE%\.dsh\cache\dsh-cf-ztna-helper\signin-browser\`).
- Per sign-in: `signin-browser/BROWSER_ID/HOSTNAME_HASH/`, where `HOSTNAME_HASH` is the first 16 hex characters of `sha256(hostname)`. Separate hostnames and browsers use separate directories so Firefox `-no-remote` and concurrent sign-ins do not collide.
- Chromium-family launch arguments: `--user-data-dir=PROFILE_DIR --no-first-run --no-default-browser-check --new-window LOGIN_URL`.
- Firefox launch arguments: `-profile PROFILE_DIR -no-remote LOGIN_URL`.
- cloudflared child environment: all PATH/Path case variants are removed, `PATH` is set to an empty `~/.dsh/cache/dsh-cf-ztna-helper/login-path` directory, and that directory is the child's working directory. Go's browser lookup therefore fails and cloudflared prints the URL instead of opening the normal browser.
- Browser executables are spawned directly as absolute paths without a shell. Arguments containing spaces stay single arguments.
- Browser child handles are tracked in memory per hostname. Closing uses a process tree: Windows runs `%SystemRoot%\System32\taskkill.exe /PID PID /T /F` without a shell; POSIX kills the spawned process group with bounded SIGTERM then SIGKILL escalation. The plugin never kills a bare PID read from disk.

Model Extensions has a Sign out on this computer card whenever the bridge is ready, including when no providers are configured. The card shows counts of local Access app/org tokens, whether the isolated profile is present, active sign-in windows and processes, and the detected isolated browser. The two-step confirmation states that it closes the plugin's isolated sign-in window, deletes that profile's cookies and cache, and removes all local Cloudflare Access app and org tokens, while leaving the normal browser, DSH provider API keys, and remote Cloudflare/IdP sessions unchanged. After successful sign-out, the card shows an explicit Start Cloudflare Access sign-in button so the user can restore access deliberately; automatic inference and discovery remain blocked until then.

Token cleanup scope:

- In `~/.cloudflared` (Windows `%USERPROFILE%\.cloudflared`), remove regular files and symlinks whose basename ends in `-token`, which covers app tokens and `-org-token` org tokens, plus companions ending in `-token.lock` or `-token.url`.
- Also remove matches from configured/learned token globs outside the default directory when they are regular files ending in `-token` or parsing as a JWT or `{ "token": "JWT" }` wrapper. This prevents a broad misconfigured glob from deleting unrelated files. External glob symlinks are not removed.
- Never follow symlinks; only the link itself is unlinked. Preserve `cert.pem`, `config.yml`, tunnel credential JSON, SSH keys/certs, directories, and unrelated files.
- Org tokens matter because cloudflared can exchange an org token for a new app token without opening a browser; leaving one behind would defeat local sign-out.

Sign-out orchestration is serialized and local-only. It cancels active cloudflared logins and closes tracked isolated browser windows first, then removes tokens and companions, then deletes the entire profile root. Before deleting the profile, it rejects a symlink root without following it, retries transient Windows locks, and verifies absence. It returns `{ complete, tokensRemoved: { app, org }, companionsRemoved, loginsCanceled, browsersClosed, profileRemoved, warnings }`. A locked or undeletable profile, surviving token/companion, or surviving sign-in process produces `complete: false` with warnings; it is not reported as a successful sign-out.

While sign-out is running or incomplete, automatic sign-in returns `signout-in-progress` or `signout-incomplete`, and request headers and model discovery fail closed with an actionable "finish local sign-out in Model Extensions" error before reading a token or opening a browser. After a successful sign-out, automatic sign-in stays blocked with `signin-required-after-signout`: request headers and model discovery fail closed with "start sign-in from Model Extensions" without reading a token or opening a browser. The local sign-out card then offers an explicit Start Cloudflare Access sign-in button; that user-initiated action clears the post-sign-out block and restores normal sign-in. Sign-in while cleanup is running or incomplete remains blocked. The operation makes no network calls and does not log or return token contents.

Limitations:

- Sign-out is local-only. It does not revoke the Access token or IdP/Cloudflare sessions server-side and does not affect in-flight requests.
- It does not delete provider API keys or other DSH credentials. A person with access to the DSH profile could still use those keys if an endpoint is reachable without Access.
- It does not clear Access cookies left in the normal browser by older plugin versions or by manually running `cloudflared access login`. Clear those once in the browser or sign out there. Manual `cloudflared access login` opens the normal browser and is not covered by local sign-out.
- The isolated sign-in window may require signing in to your identity provider again instead of reusing the normal browser's SSO session.
- If DSH restarts while an isolated browser window remains open, the plugin no longer has a safe process handle. It does not kill an unverified PID; it reports the locked profile and asks you to close the isolated window and retry sign-out.
- Deleting app/org tokens affects other cloudflared Access commands run by the same user. Tunnel credentials, certs, and config are preserved.

Challenge markers are Cloudflare-specific:

- A `302` `Location` to `*.cloudflareaccess.com/cdn-cgi/access/`.
- A `WWW-Authenticate` header starting with `Cloudflare-Access`.
- A final response URL at `cloudflareaccess.com/cdn-cgi/access/`.

Why a cookie and not OAuth Bearer: `Cookie: CF_Authorization` rides separately from the provider's `Authorization: Bearer KEY`, so the edge cookie and origin API key coexist. The app's resource metadata lists only `cloudflared`; RFC 9728 OAuth is not implemented.

### Models page probe

The built-in Models page probe lives inside `app.asar` and cannot be patched through the bundle flow. The plugin does not patch `app.asar`. Instead, it wraps the server-side `ctx.llm.discoverModels` method for the `llm-pi-ai` namespace:

- A known ZTNA endpoint gets the newest Access cookie and `Accept-Encoding: identity`, then its JSON model listing is parsed normally.
- A missing, expired, or invalid token returns an actionable error naming the hostname and sign-in state instead of `did not answer with JSON`. Fetch available models is an explicit model refresh, so it starts isolated sign-in directly.
- When cloudflared was auto-downloaded, the error names the downloaded binary path.
- An unknown endpoint that answers with a Cloudflare Access challenge is learned and gets the same sign-in flow; the next fetch uses the cookie.
- A non-JSON HTML reply reports HTTP status and content type with the Access sign-in hint.
- Plain endpoints and other settings namespaces keep the official discovery behavior.

Automatic sign-in no longer lets cloudflared open a browser: the plugin suppresses its browser launcher through PATH and opens the printed URL in the isolated profile. On Linux, the manual troubleshooting command still repairs an invalid `BROWSER` from installed browser candidates (`brave`, `chromium`, `google-chrome`, `firefox`, and related names) and sets `XDG_CURRENT_DESKTOP=X-Generic` so `xdg-open` uses its generic path. A manually run command opens the normal browser and is not covered by local sign-out.

### First ZTNA endpoint onboarding

When no providers are configured, Model Extensions shows a guided card instead of an empty message:

1. Enter the base URL of a Cloudflare Access protected `/v1/` endpoint and click Check endpoint.
2. The plugin derives the hostname, login URL, and token glob, reports the Access token state, and probes the derived `/models` endpoint when a valid token exists.
3. If the token is missing or expired, click Start Cloudflare Access sign-in and finish the sign-in in the plugin's isolated sign-in window.
4. Check again until the endpoint is ready, then add a custom provider on the Models page with the same base URL and API key.

The loopback-only bridge route `POST /api/dsh-cf-ztna-helper/cloudflare-onboarding` accepts JSON `{ "baseURL": "https://HOSTNAME/v1/" }` and returns HTTP 200 `{ ok: true, value: { baseURL, hostname, loginUrl, tokenGlob, token, endpoint, ready } }`, or HTTP 200 `{ ok: false, code: "invalid-base-url", message }`. Malformed JSON is HTTP 400, non-loopback 403, and non-POST 405. It never exposes token values.

The onboarding card and the local sign-out card are both shown whenever the bridge is ready. Access cookies left in the normal browser by older plugin versions or manual cloudflared sign-in are outside local sign-out.

### Cordis service, bridge route, and pollmodels

- The plugin registers the optional Cordis service `llmPiAiHeadersCloudflare` with `ensureLogin({ baseURL, userInitiated? })`, `detectChallenge`, `ztnaFromBaseURL`, and `cookieForHostname`. `ensureLogin` returns promptly with `{ ok, code, message }`, plus optional `binary`, `binarySource`, `browser: { id, name }`, `browserId`, and `browserName` details. Passing `userInitiated: true` starts or joins the per-hostname login directly; omitting it prompts instead of opening a window. The service API is otherwise unchanged.
- The loopback-only bridge route `POST /api/dsh-cf-ztna-helper/cloudflare-login` accepts JSON `{ "baseURL": "https://HOSTNAME/v1" }`; omit `baseURL` to use the configured login URL. It is a user-initiated action, so success returns HTTP 200 `{ ok: true, value: { ok: true, code: "login-started" | "login-already-running", message, binary?, binarySource?, browser?, browserId?, browserName? } }`; failures return HTTP 200 `{ ok: false, code, message }`. Failure codes include `no-isolated-browser`, `no-cloudflared`, `login-url-timeout`, `browser-launch-error`, `signout-in-progress`, `signout-incomplete`, and `signin-required-after-signout` (an explicit login clears only the last code, never incomplete cleanup). Malformed JSON is HTTP 400, non-loopback 403, and non-POST 405. It does not wait for sign-in to finish and never exposes token values.
- The bridge `describe` response also carries `authPrompt` (hostname, loginUrl, message, manualCommand, createdAt, state) for the Model Extensions notice and `localSignOut` with `{ appTokens, orgTokens, profilePresent, activeLogins, activeBrowserWindows, signInBrowser, blocked, signInRequired }`. It never exposes token values, token filenames, or profile contents. The loopback-only `POST /api/dsh-cf-ztna-helper/cloudflare-prompt-dismiss` accepts JSON `{ "hostname": "HOSTNAME" }` to clear the notice.
- The loopback-only bridge route `POST /api/dsh-cf-ztna-helper/cloudflare-signout` accepts JSON `{}` (any JSON object body is accepted and ignored), clears pending sign-in prompts, and always clears all local Access material, not only the selected provider. It returns HTTP 200 `{ ok: true, value: { complete, tokensRemoved: { app, org }, companionsRemoved, loginsCanceled, browsersClosed, profileRemoved, warnings } }` for success or partial cleanup; unexpected failures return HTTP 200 `{ ok: false, code: "signout-failed", message }`. Malformed JSON or a non-object body is HTTP 400, non-loopback 403, and non-POST 405.
- pollmodels has an optional hook: when its provider fetch gets a Cloudflare Access challenge, it looks up `llmPiAiHeadersCloudflare` and calls `ensureLogin` for that endpoint. Scheduled and mount polls omit `userInitiated`, so they prompt; the model menu Refresh models button and `/pollmodels refresh` pass `userInitiated: true`, so they start sign-in directly. If this plugin is absent, pollmodels behaves exactly as before. There is no hard dependency.

## Model Extensions

The Settings sidebar "Model Extensions" section, between "Models" and "Plugins", edits the official `llm-pi-ai` settings namespace without replacing the official adapter.

- **Custom request headers.** Add per-provider headers such as `User-Agent: opencode/1.18.18` for OpenCode Zen. The official adapter filters `user-agent` as a reserved attribution header, so the plugin restores it in the lower pi-ai `transformHeaders` hook after all headers are merged.
- **Key round-robin.** Configure multiple API keys for one provider. Each request picks the next key and injects it into the chosen header, default `Authorization`. The Models page main key (`apiKeyEnv`) automatically becomes slot 1; extra keys queue after it.
- **Per-provider retry policy.** Edit the official `retryPolicy` fields: mode, max retries, retryable error codes, backoff, initial delay, max delay, and jitter ratio, with one-click restore to defaults.
- **Key health.** The key pool card shows call count, failure count, last error code, suspected keys, and cooldown timers. Quota failures cool the key down and return it automatically when the reset time arrives.
- **Cloudflare tunnel check.** The card follows the provider selected in the dropdown and lists enabled flag, provider route, tunnel origin, derived tunnel endpoint, token file, cookie header, Accept-Encoding, login URL, and optional local origin probe. The Check Cloudflare tunnel button probes that selected provider's tunnel endpoint with the Access cookie and reports installed or verified cached cloudflared status, macOS launch agent status (skipped off macOS), tunnel HA connections when applicable, Access token validity, and local origin health only when `originUrl` is explicitly configured.
- **Sign out on this computer.** The card is independent of the selected provider and is shown even with no providers configured. It reports Access app/org token counts, isolated profile presence, active sign-in windows and processes, and the detected isolated browser. Its two-step confirmation closes the plugin's isolated sign-in window, deletes that profile's cookies/cache, and removes all local Cloudflare Access app/org tokens. Partial cleanup is shown as "not fully signed out" with warnings and retry guidance. After successful cleanup, automatic requests stay blocked until the user clicks the card's explicit Start Cloudflare Access sign-in button. Normal browser profiles, DSH provider API keys, and remote Cloudflare/IdP sessions are untouched.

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

- No token or API key belongs in package files. The bridge routes are loopback-only, POST-only, and never expose token values. The sign-out route is local-only and makes no network calls; it does not revoke remote Cloudflare or IdP sessions.
- Before running code from a new npm, Git, or downloaded version, review newly added code for unexpected network calls, credential logging, or process execution. Apply the same review before first running any auto-downloaded cloudflared binary.
- Review every upstream update for malware and telemetry before bumping pins. Upstream xsluck/dsh-llm-pi-ai-headers stays pinned at `0.6.0`; do not auto-update it.
- The bootstrap scripts download only official Cloudflare GitHub release assets, verify the pinned SHA-256, install only under your home directory, and need no admin rights.
- Cloudflare publishes no release checksums file. See [cloudflare/cloudflared issue #1617](https://github.com/cloudflare/cloudflared/issues/1617). The pinned digests above are the integrity check.
- The upstream project [xsluck/dsh-llm-pi-ai-headers](https://github.com/xsluck/dsh-llm-pi-ai-headers) is pinned at upstream package version `0.6.0`. Project changes are listed in [CHANGELOG.md](CHANGELOG.md) and handoff notes.

### Pinned components

| Component | Pinned version | Verification |
|---|---|---|
| cloudflared | `2026.12.2` | SHA-256 digests in the table above; runtime and bootstrap abort on mismatch |
| DeepSeek Harness desktop | `0.4.0-rc.2` (tested on macOS with DSH 0.4.0-rc.2) | Windows x64 official installer SHA-512 `52b4da23b4df0077a72bcf1ca2f7f6228c55bc58c59e47db7a84ae1508de1a6fb4103853ef959a96660f68f0e3b7bf1a7cc332106f3ba89fcc64717ee736d154`; enforced by `windows/install.ps1` |
| upstream plugin project | `0.6.0` | reviewed and kept pinned; do not auto-update |

### Telemetry and privacy

- DeepSeek Harness: install the companion [dsh-no-telemetry](https://github.com/Kinsman4249/dsh-no-telemetry) bundle (`dsh plugin --profile PROFILE add github:Kinsman4249/dsh-no-telemetry`) to turn off telemetry, session-log upload, plugin inventory, and identifying headers. For a quick environment-only opt-out, set any non-empty `DSH_TELEMETRY_DISABLED` value; `DSH_TELEMETRY_MODE` can select `DISABLED`, `FEEDBACK_ONLY`, `FEEDBACK`, or `PRODUCT`. The environment switches do not cover every stock DSH upload path, so the bundle is recommended.
- cloudflared: open source under Apache License 2.0 ([cloudflare/cloudflared](https://github.com/cloudflare/cloudflared)). The pinned `2026.12.2` client initializes Sentry telemetry with a hardcoded DSN for its `access` and `tunnel` commands. This version has no CLI flag or environment variable that disables it; `--no-autoupdate` only disables periodic update checks/restarts, and `--management-diagnostics=false` disables local diagnostics/metrics endpoints. Upstream issue [cloudflare/cloudflared#1298](https://github.com/cloudflare/cloudflared/issues/1298) requests an opt-out. If telemetry-free cloudflared is required, patch or rebuild it from source.
- Re-check telemetry and malware behavior on every upstream version bump; this project cannot track upstream continuously, so pins are updated only after review.

## Compatibility

Tested DeepSeek Harness versions and the release or branch to use:

The plugin declares `engines.dsh` `^0.4.0-rc.1`, so DSH 0.4.0-rc.1 and 0.4.0-rc.2 both load it; the rc.1 and rc.2 core packages it imports are identical.

| DSH version | Release or branch | Verification notes |
|---|---|---|
| `0.4.0-rc.2` | `main`, release `v0.15.0` (package `0.15.0`; upstream pin `0.6.0`) | Windows 11 VM 2026-12-31: 30 rotation + 37 ZTNA + 10 local sign-out + 14 regression tests pass; isolated Edge sign-in opened with `--user-data-dir` under the plugin profile, wrote app/org tokens, and auto-closed; sign-out removed tokens and profile and post-sign-out discovery failed closed; explicit sign-in restored access; a locked profile reported partial cleanup and cleared on retry. macOS desktop 2026-12-31 origin refresh at `main` commit `7c592c4`: 37 ZTNA + 10 local sign-out + 14 regression tests pass (rotation script OK); throwaway Host `describe`/`cloudflare-check` HTTP 200 (summary `needs attention`; tunnel endpoint skipped, other checks ok); bundle accepted and row active after Host restart; no telemetry. Earlier macOS desktop 2026-12-29 checks passed. |
| `0.4.0-rc.1` | `main` (package `0.8.0`; upstream pin `0.6.0`); `linux-0.4` keeps the rc.1-only `v0.13.0` line | Linux web 2026-12-30: 30 rotation + 37 ZTNA + 10 local sign-out + 14 regression tests pass; plugin manager lists the bundle with no compatibility error and row active under DSH 0.4.0-rc.1. Earlier live `describe` and `cloudflare-check` HTTP 200 verification remains. |

## Troubleshooting

### Tunnel inference failures

Model discovery through a Cloudflare Access tunnel can work while inference fails with socket or stream errors:

- Windows: `terminated: other side closed (UND_ERR_SOCKET)` after retries.
- Linux: `terminated: Stream closed with error code NGHTTP2_INTERNAL_ERROR (ERR_HTTP2_STREAM_ERROR)` after retries.

**Root cause.** A macOS connector launch agent was running the cloudflared app-bundle binary (`/Applications/Cloudflared.app/Contents/MacOS/cloudflared`) instead of the standalone Developer ID-signed CLI binary (for example `~/.local/bin/cloudflared`). Both reported cloudflared 2026.12.2, but the app-bundle binary behaved differently on the connector host:

- With default QUIC, sustained streaming completions reset after about 3 seconds. curl reported `INTERNAL_ERROR` (HTTP/2 stream error) and the connector logged `unexpected EOF` on the origin connection.
- With `--protocol http2`, all four connections registered with `protocol=http2`, then the edge closed every connection about 3 seconds later with `connection with edge closed`. Connections retried and flapped, `cloudflared_tunnel_ha_connections` stayed 0, and `/v1/models` returned 502.
- With the standalone CLI binary and default QUIC, 4 HA connections stayed registered, 0 errors were logged, and long streaming completions finished with `[DONE]`.
- The standalone CLI binary also kept HTTP/2 stable, so HTTP/2 was not required once the correct binary was used.

The earlier hypothesis that large POST bodies alone were cut off over QUIC was incomplete. On the tested connector host:

- Direct origin streams completed normally.
- Through the app-bundle connector, invalid-JSON POSTs from 250KB to 1MB passed (422 in 0.5-1.25s), short streams passed, and sustained streams failed after about 3 seconds. The trigger was sustained response streaming, not request body size alone.
- `Accept-Encoding: identity`, cloudflared-style `Host` and `User-Agent` headers, removing `--edge-bind-address`, and `--region us` did not change the app-bundle failure.

**Fix on the connector host.** Run the standalone CLI binary with default QUIC and auto-updates enabled on the connector host:

```text
cloudflared tunnel [--edge-bind-address HOST_IP] run --token-file TOKEN_FILE
```

Use the standalone CLI path and keep any existing edge-bind-address and token-file arguments configured for the tunnel. The connector host receives cloudflared security updates automatically; the repository, plugin download fallback, and bootstrap scripts stay pinned to cloudflared 2026.12.2 for other machines.

Verify the connector after restarting:

- The launch agent plist is valid and launchd reports it running.
- Startup logs show the standalone CLI path, `Initial protocol quic`, and four registered `protocol=quic` connections. Auto-update logging is enabled when auto-updates are configured.
- `cloudflared_tunnel_ha_connections` is 4 and `cloudflared_tunnel_request_errors` is 0.
- Discovery returns 200, a sustained streaming completion finishes with `[DONE]`, and a 1MB invalid POST returns 422 promptly.
- The cached Cloudflare Access token is valid; if expired, sign in again.

HTTP/2 remains available with `--protocol http2` or `TUNNEL_TRANSPORT_PROTOCOL=http2` for connector hosts where QUIC is unavailable, but verify `cloudflared_tunnel_ha_connections` stays at 4 and test a long stream. Do not apply `--protocol http2` to the app-bundle binary; it caused edge closes and 502s in testing. Forcing HTTP/1.1 in DSH or retrying the same request is not a reliable fix.

**Client-side verification.** After the connector fix, test inference on Windows and Linux clients with the tunnel provider. Verified on Linux and Windows clients: discovery returned 200 and sustained streaming completions finished with `[DONE]`.

1. Confirm the connector host is running the standalone CLI binary, not the app-bundle binary. Check the launch agent `ProgramArguments` and the running process path; startup logs should show `Initial protocol quic` and four connections.
2. Test inference on Windows and Linux clients with the tunnel provider:
   - Windows: expect no `UND_ERR_SOCKET` and a completed stream.
   - Linux: expect no `NGHTTP2_INTERNAL_ERROR` and a completed stream.
   - Keep model discovery (`GET /models`) as the control.
3. If a client still fails, capture the connector binary path, connector logs, Cloudflare Ray IDs, client error code, request duration and size, and whether the client used IPv4/IPv6. Compare against direct origin access and a shorter stream.

**Online guidance checked.**

- Cloudflare run parameters confirm `--protocol http2` or `TUNNEL_TRANSPORT_PROTOCOL=http2` is valid for remotely managed tunnels, and QUIC is the recommended default: https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/configure-tunnels/run-parameters/#protocol
- Cloudflare troubleshooting confirms outbound TCP/UDP port 7844 and notes that only one cloudflared service instance should run on a machine: https://developers.cloudflare.com/tunnel/troubleshooting/
- Cloudflare's streaming guidance says responses are buffered unless the origin sends `Content-Type: text/event-stream`.
- Related upstream reports describe transport instability symptoms but do not describe this app-bundle binary behavior: cloudflared issues [#1852](https://github.com/cloudflare/cloudflared/issues/1852) and [#1861](https://github.com/cloudflare/cloudflared/issues/1861).
- Community reports also describe HTTP/2 connections closing with `connection with edge closed` on macOS and Windows; do not deploy HTTP/2 on the app-bundle binary as a fix.

**Secret handling.** Do not print or commit `CF_Authorization` token values, API keys, tunnel tokens, or connector credentials. Capture only metadata and redacted headers in investigation artifacts.

**Plugin behavior.** Automatic sign-in suppresses cloudflared's browser launcher and opens the printed URL in the isolated profile. Linux manual troubleshooting commands still include the repaired `BROWSER=...` prefix; invalid or non-executable `BROWSER` values are repaired only for that manual helper, and `XDG_CURRENT_DESKTOP=X-Generic` keeps `xdg-open` from ignoring `BROWSER` on GNOME/KDE/XFCE. Request routing metadata is recorded only after cookie injection succeeds, so a failed request-headers hook cannot poison the next request's sign-in mode.

### Other issues

- **A model listing says `did not answer with JSON` on a Cloudflare endpoint.** Update the plugin so the Models page discovery wrapper is loaded, restart DSH, and retry Fetch available models. You should see a Cloudflare Access sign-in error instead.
- **`cloudflared` is not found in your shell.** The plugin may be using its verified cache binary. The error message and manual fallback command include the full cached path. Add `~/.dsh/cache/cloudflared/2026.12.2` to PATH or run the bootstrap script to install cloudflared under `~/.local/bin`.
- **The sign-in window does not open on Linux.** Automatic sign-in suppresses cloudflared's own browser launch and opens the printed URL in the isolated profile. Install Chrome, Chromium, Edge, Brave, or Firefox on PATH, or the result is `no-isolated-browser`; the plugin does not fall back to the default browser. A GUI browser also needs `DISPLAY` or `WAYLAND_DISPLAY`. With a valid cached token, cloudflared returns the token silently, so no popup is expected. The old Linux `BROWSER` repair now applies only to manual troubleshooting commands; a manually run `cloudflared access login` opens the normal browser and its cookies are outside local sign-out.
- **Sign out is incomplete.** Close the isolated sign-in window and retry. On Windows, locked profile files can briefly block deletion; the plugin retries transient EBUSY/EPERM/ENOTEMPTY errors and reports incomplete cleanup rather than success. If DSH restarted while an isolated window remained open, the plugin cannot safely kill it and asks you to close it before retrying.
- **The gateway answers `401` after Cloudflare sign-in succeeds.** Cloudflare Access only gates the edge. Supply the origin API key in the provider configuration or the Models page discovery form.
- **The tunnel check reports cloudflared missing.** The check counts both installed binaries and the verified cache at `~/.dsh/cache/cloudflared/2026.12.2/cloudflared`. If neither exists, install the official cloudflared client from [cloudflare/cloudflared releases](https://github.com/cloudflare/cloudflared/releases), or `brew install cloudflared` on macOS, then load or restart the launch agent `com.cloudflare.cloudflared`. For a tunnel connector running on another host, local metrics and the launch agent check do not apply; install or restart the standalone CLI binary there and use the binary fix above when inference resets.

## License and attribution

MIT. Maintained by Kinsman4249.

## Third-party attribution

Cloudflare ZTNA Helper is built on the pinned upstream project [xsluck/dsh-llm-pi-ai-headers](https://github.com/xsluck/dsh-llm-pi-ai-headers) (package `0.6.0`) and uses Cloudflare's open-source cloudflared client. Cloudflare and DeepSeek names and logos belong to their respective owners. Project history is in [CHANGELOG.md](CHANGELOG.md) and handoff notes.
