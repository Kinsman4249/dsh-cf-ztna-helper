# Changelog

All notable changes to this fork are documented in this file.

## [Unreleased]

## [0.16.0] - 2026-12-31

### Changed

- Local package version now tracks release tags (0.15.0 for v0.15.0); release workflow validates and stamps npm plugin versions.

### Fixed

- Corrected the tunnel inference troubleshooting notes: a macOS app-bundle cloudflared binary caused long-stream resets and HTTP/2 edge-close flapping; the standalone Developer ID-signed CLI binary with default QUIC fixes both. Connector hosts auto-update cloudflared while the repo/plugin pin remains 2026.12.2.

## [0.15.0] - 2026-12-31

### Added

- Added `plugin/signin-browser.mjs` for isolated profile detection, launch, per-hostname child tracking, Windows taskkill/POSIX process-group termination, and profile deletion.
- Added `plugin/local-signout.mjs` for serialized local-only token/companion cleanup, cancellation of active logins, profile deletion, partial-result warnings, and fail-closed state.
- Added loopback-only POST `/api/dsh-cf-ztna-helper/cloudflare-signout`, `localSignOut` in describe, fail-closed request/discovery behavior, and the Model Extensions Sign out on this computer card with English/Chinese copy.
- Added `test-local-signout.mjs`, updated login/UI regression tests, installer module lists, README, and AGENTS decisions. Real Windows 11 VM acceptance still pending.

### Changed

- Cloudflared sign-in now suppresses its own browser launcher, waits for the printed login URL, opens the plugin-owned isolated profile, and auto-closes the tracked window when login ends.
- After successful sign-out, automatic sign-in stays blocked (`signin-required-after-signout`) until the user explicitly clicks Start Cloudflare Access sign-in in Model Extensions; that explicit login clears the post-sign-out block without bypassing incomplete cleanup.

## [0.14.4] - 2026-12-30

### Fixed

- Windows installer: `Test-DshInstalled` now counts DeepSeek Harness only when `Find-DshCli` finds a `dsh` CLI or `DeepSeek Harness.exe` exists in a known install root; a leftover `%USERPROFILE%\.dsh\profiles` folder or an empty install directory after uninstalling DeepSeek Harness no longer reports it as installed. Added regression assertions plus README and AGENTS notes.

## [0.14.3] - 2026-12-30

### Changed

- Widened `engines.dsh` and the DSH `peerDependencies` ranges from `^0.4.0-rc.2` to `^0.4.0-rc.1`, accepting DSH 0.4.0-rc.1 alongside 0.4.0-rc.2 after confirming the imported rc.1 and rc.2 core packages are byte-identical; updated AGENTS.md, the README compatibility table, and test-regression.mjs.
- Consolidated the tunnel inference investigation notes from `docs/tunnel-inference.md` into the README Troubleshooting section, covering symptoms, root cause, connector fix, verification checklist, online guidance, plugin behavior, and secret handling; removed the tracked `docs/tunnel-inference.md` file and updated AGENTS.md and test-regression.mjs.
- Documented the cloudflared connector fix: the app-bundle binary resets sustained streaming responses after about 3 seconds and its HTTP/2 connections are closed by the edge, while the standalone Developer ID-signed CLI binary with default QUIC keeps 4 HA connections and completes long streams; noted Linux and Windows client tunnel verification.

### Fixed

- Linux manual sign-in browser fallback: `manualLoginCommand` includes the repaired `BROWSER=...` prefix, `loginEnvironment` rejects non-executable `BROWSER` paths and sets `XDG_CURRENT_DESKTOP=X-Generic` so xdg-open honors `BROWSER` on GNOME/KDE/XFCE, and sign-in errors from cookie validation, request headers, challenges, discovery, and login completion use the resolved cloudflared path with the repaired browser command.
- Request routing metadata is recorded only after cookie injection succeeds, so a failed request-headers hook cannot leave a stale purpose that misclassifies the next request's sign-in mode.
- Made the ZTNA tests Windows-portable: the `findCloudflared` platform test builds the `~/.local` Linux expectation with `path.join` (Windows hosts return backslash paths from `expandHome`), the non-executable `BROWSER` sub-case is skipped on Windows, and the `cloudflared access login` assertions accept `cloudflared.exe` from the resolved cached binary on Windows.
- Verified tunnel inference on Linux (DSH 0.4.0-rc.1 host) and Windows (agent-vm Windows 11 VM, Node 22.12, cloudflared 2026.12.2 auto-downloaded and SHA-verified): `npm test` passes 30 rotation + 37 ZTNA + 12 regression, discovery returns HTTP 200, and streaming `chat/completions` for `DeepSeek-V4.1-Flash-1214-oQ2h-ngram-mtp` returns HTTP 200 ending in `[DONE]` with content `tunnel-ok`.

## [0.14.2] - 2026-12-30

## [0.14.1] - 2026-12-30

### Changed

- Refreshed the package, locale, and GitHub repository description to a benefit-led blurb and replaced legacy npm keywords and GitHub topics with focused discovery tags for DeepSeek Harness, Cloudflare Access and ZTNA, cloudflared, LLM endpoints, request headers, API key rotation, and model discovery.
- Made the Windows installer pin cloudflared `2026.12.2` explicitly and enforce the pinned Windows SHA-256 digests; regression tests now check that the plugin, bootstrap scripts, release workflow, Windows installer, and docs agree on the same cloudflared version.

### Fixed

- Fixed the Windows installer's DeepSeek Harness bootstrap: the official installer now runs silently (`/S`) so it auto-closes without launching DeepSeek Harness, and setup initializes the desktop profile headlessly before registering the plugin, removing the need to close DSH before setup can proceed.

## [0.14.0] - 2026-12-30

### Added

- Added a per-user Control Panel uninstall entry for the Windows self-extracting installer; uninstalling removes the AppData install directory, its registry keys, the install directory from the user PATH, and the plugin from the DSH profile when `dsh` is available.

## [0.13.3] - 2026-12-30

### Removed

- Removed the central arrow overlay from `icon.svg` so the split-color shield outline no longer obscures the Cloudflare cloud and DeepSeek whale.

### Fixed

- Fixed the Windows self-extracting installer so `lib/`, `plugin/`, `patches/`, and `locale/` are installed as subdirectories instead of being flattened into the install root, which left the installed plugin missing `lib/index.js`; `windows/install.ps1` now checks the required plugin files before and after `dsh plugin add`.

## [0.13.2] - 2026-12-29

### Changed

- Documented the `linux-0.4` compatibility branch for DSH 0.4.0-rc.1, refreshed the rc.1 README compatibility row for Linux web testing, and recorded the rc.1 live check results.

## [0.13.1] - 2026-12-29

### Changed

- Regression-tested on DSH 0.4.0-rc.2 macOS desktop on 2026-12-29 and added the rc.2 row to the README compatibility table.
- Updated the DeepSeek Harness pin to 0.4.0-rc.2 in package.json, pnpm release-age excludes, windows/install.ps1 (installer version and SHA-512), README/AGENTS pins, and regression tests.

## [0.13.0] - 2026-12-29

### Added

- `userInitiated` signaling to `llmPiAiHeadersCloudflare.ensureLogin` and pollmodels explicit refresh; `authPrompt` in bridge describe, the loopback `cloudflare-prompt-dismiss` route, and the Model Extensions notice card.

### Changed

- Gate Cloudflare Access sign-in so explicit user inference and explicit model refresh still open cloudflared directly, while background startup, scheduled pollmodels polls, auxiliary model requests, and discovery fallbacks prompt in an idle DSH session or show a Model Extensions notice and open the browser only after confirmation.

## [0.12.1] - 2026-12-29

## [0.12.0] - 2026-12-28

### Added

- Added Windows self-extracting installers for x64 and x86 built by a new `windows-installer` release workflow job, installing per-user under `%LOCALAPPDATA%\Programs\dsh-cf-ztna-helper`, detecting existing DeepSeek Harness and cloudflared, and registering the plugin.
- Added first-ZTNA onboarding: when no providers are configured, Model Extensions shows a guided card that checks a Cloudflare Access protected `/v1/` base URL through the loopback-only `/api/dsh-cf-ztna-helper/cloudflare-onboarding` route, probes the derived `/models` endpoint, starts browser sign-in, and guides provider setup.
- Added `locale/en.json` plugin metadata with the title `Cloudflare ZTNA Helper` and a matching package description.
- Added `test-regression.mjs` covering Windows installer scripts and pins, telemetry docs, icon composition, onboarding client wiring, and package test wiring, and kept it in `npm test`.
- Refreshed `icon.svg` to combine an orange Cloudflare cloud and a black DeepSeek whale with a split-color shield-arrow overlay.

### Changed

- Updated README with a three-step connection flow, Windows self-extracting installer instructions, first-ZTNA onboarding, pinned components, telemetry and privacy notes, and moved attribution to `Third-party attribution`.
- Updated AGENTS.md with upstream malware and telemetry review rules, DeepSeek Harness and cloudflared pins, Windows installer details, onboarding, and regression test notes.
- Updated package and GitHub metadata to drop `fork` wording while keeping attribution in the README.

### Fixed

- Fixed Windows runtime issues: added AppData cloudflared candidates to `findCloudflared`, fixed the `$asset:` interpolation bug in `bootstrap.ps1`, and renamed `$isWindows` to `$onWindows` so PowerShell 7 accepts it.

## [0.11.0] - 2026-12-28

### Added

- Wrapped `ctx.llm.discoverModels` for the `llm-pi-ai` namespace so Cloudflare Access endpoints received the newest `CF_Authorization` cookie with `Accept-Encoding: identity`, challenge detection, browser sign-in, and an actionable error naming the hostname and manual login command instead of `did not answer with JSON`; unknown endpoints that answered with an Access challenge were learned and handled the same way, while plain endpoints and other namespaces kept the original discovery path.
- Added dynamic selected-provider tunnel checks: the Model Extensions tunnel card and `/cloudflare-check` followed the provider selected in the UI, derived that provider's tunnel endpoint, counted installed or verified cached cloudflared via `cachedCloudflaredPath`, and skipped non-applicable launch agent checks off macOS; local metrics/origin were required only when `originUrl` was explicitly configured.

### Changed

- Renamed the package and plugin identity to `@Kinsman4249/dsh-cf-ztna-helper` / `dsh-cf-ztna-helper` and updated the cordis row id/name, client module id, bridge prefix to `/api/dsh-cf-ztna-helper`, logs, installer messages, and docs; the README was rewritten as marketing-facing Markdown with no HTML and states cloudflared is auto-downloaded for supported Windows/macOS/Linux targets rather than cloned from the repo. GitHub repository URLs still point at `Kinsman4249/dsh-llm-pi-ai-headers` until the remote is renamed.
- Removed hardcoded example provider and host defaults from `ACCESS_DEFAULTS`; request-path and discovery selection picked the first configured provider with an Access token or learned challenge unless `cloudflareAccess.provider` was explicit.

### Fixed

- Distinguished installed and auto-downloaded cloudflared through `resolveCloudflaredInfo`, used the resolved binary path in manual fallback commands so a cached download ran even when `cloudflared` was not on PATH, and repaired an invalid Linux `BROWSER` value for the cloudflared child from installed browser candidates while reporting the note; `ensureCloudflareLogin` results included optional `binary`, `binarySource`, and `browserNote` fields.

## [0.10.0] - 2026-12-28

### Added

- Added automatic Cloudflare Access (ZTNA) sign-in for LLM requests: cookie injection derived from each provider `baseURL`, challenge detection in the LLM request path (302 `Location`, `www-authenticate`, final URL), per-hostname fire-and-forget `cloudflared access login` with a lock, optional `cloudflareAccess` override, loopback-only `POST /api/dsh-llm-pi-ai-headers/cloudflare-login` route, and Cordis service `llmPiAiHeadersCloudflare` (`ensureLogin`, `detectChallenge`, `ztnaFromBaseURL`, `cookieForHostname`).
- Added cross-platform cloudflared resolution and verified auto-download fallback pinned to cloudflared 2026.12.2 with SHA-256 digests, plus one-command `bootstrap.sh` and `bootstrap.ps1` scripts that install portable cloudflared and add the plugin to the current DSH profile.
- Added the optional pollmodels hook through `llmPiAiHeadersCloudflare`; pollmodels runs unchanged when this plugin is absent.

### Changed

- Updated README.md and AGENTS.md for ZTNA setup, bootstrap, pinned hashes, Models-page limitation, and DSH 0.4.0-rc.1 compatibility; fork package version is 0.8.0 while the upstream pin stays 0.6.0.

## [0.9.5] - 2026-12-27

## [0.9.4] - 2026-12-27

### Changed

- Updated LICENSE copyright holder and package.json author to Kinsman4249/Ethan Antonio while preserving upstream attribution.

## [0.9.3] - 2026-12-27

### Changed

- Added a `## Pinning for cybersecurity` note to README.md explaining that upstream fork xsluck/dsh-llm-pi-ai-headers package 0.6.0 is pinned for cybersecurity reasons and the automated tooling chain checks downloaded upstream code.
- Genericized README install and usage directions with `<profile>` and `<path-to-repo>` placeholders; replaced personal Cloudflare tunnel host, token glob, credential name, and provider details with generic config instructions.

## [0.9.2] - 2026-12-27

### Changed

- Added upstream attribution link to README.md naming xsluck/dsh-llm-pi-ai-headers.

## [0.9.1] - 2026-12-27

### Added

- Added a `## DSH compatibility` table to README.md mapping tested DSH versions to release/branch and verification notes.

## [0.9.0] - 2026-12-27

### Added

- Added template scaffolding: `.github/workflows/release.yml` (bundles `.tar.gz` and `.zip` release assets), `lint-ascii.yml`, issue templates, PR template, `.gitattributes`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, and `SECURITY.md`.

## [0.8.1] - 2026-12-27

### Changed

- Added a "Changes in this fork" section to README.md highlighting the package rename, English-only rewrite, icon addition, Cloudflare tunnel fork features, and release history.

## [0.8.0] - 2026-12-27

### Added

- Added icon.svg and wired icon metadata and exports.

### Changed

- Renamed the package to `@Kinsman4249/dsh-llm-pi-ai-headers`; updated the bundle row, client module id, installer message, package metadata, and README install commands.
- Rewrote README.md in English-only direct voice.

## [0.7.0] - 2026-12-27

### Added

- Forked `xsluck/dsh-llm-pi-ai-headers` 0.6.0 and adapted it to DSH 0.4.0-rc.1.
- Added a Cloudflare tunnel provider route in the profile `llm-pi-ai.providers`
  dictionary, with Cloudflare Access cookie injection from the newest
  cloudflared token file and `Accept-Encoding: identity`.
- Added a Cloudflare tunnel check card/button in Model Extensions showing
  tunnel settings and guidance for cloudflared install, launch agent, token
  login, tunnel restart, and origin health.
- Added a UI note explaining built-in tunnel headers are injected automatically
  and are not listed as custom headers.

### Fixed

- Fixed tunnel SSE termination for tool-rich/large requests by forcing
  `Accept-Encoding: identity`.
- Fixed Model Extensions visibility of the tunnel provider by moving it into
  the profile dictionary.
