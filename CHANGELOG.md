# Changelog

All notable changes to this fork are documented in this file.

## [Unreleased]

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
