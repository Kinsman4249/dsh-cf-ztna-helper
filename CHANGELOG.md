# Changelog

All notable changes to this fork are documented in this file.

## [Unreleased]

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
- Removed hardcoded `omlx-tunnel`/`inference.ethanantonio.com`/`127.0.0.1:8000` defaults from `ACCESS_DEFAULTS`; request-path and discovery selection picked the first configured provider with an Access token or learned challenge unless `cloudflareAccess.provider` was explicit.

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
- Added an `omlx-tunnel` provider route in the profile `llm-pi-ai.providers`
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
