/**
 * Static regression coverage for the recent Windows installer, pinning,
 * telemetry documentation, icon, and first-ZTNA onboarding wiring.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

function read(relativePath) {
  return fs.readFileSync(new URL(relativePath, import.meta.url), 'utf8')
}

test('Windows installer scripts contain the pinned components and expected behavior', () => {
  const install = read('./windows/install.ps1')
  assert.match(install, /\$DshPinnedVersion = '0\.4\.0-rc\.2'/)
  assert.match(install, /52b4da23b4df0077a72bcf1ca2f7f6228c55bc58c59e47db7a84ae1508de1a6fb4103853ef959a96660f68f0e3b7bf1a7cc332106f3ba89fcc64717ee736d154/)
  assert.match(install, /https:\/\/download\.deepseek\.com\/desktop\/dsh-latest-windows-x64\.exe/)
  assert.match(install, /function Find-DshCli/)
  assert.match(install, /function Test-DshInstalled/)
  assert.match(install, /function Find-Cloudflared/)
  assert.match(install, /function Install-DshOfficial/)
  assert.match(install, /function Install-BundledCloudflared/)
  assert.match(install, /function Install-Plugin/)
  assert.match(install, /SetEnvironmentVariable\('Path', \$newPath, 'User'\)/)
  assert.match(install, /-Verb RunAs/)
  assert.match(install, /LOCALAPPDATA/)

  const nsis = read('./windows/dsh-cf-ztna-helper.nsi')
  assert.match(nsis, /RequestExecutionLevel user/)
  assert.match(nsis, /\$LOCALAPPDATA\\Programs\\dsh-cf-ztna-helper/)
  assert.match(nsis, /cloudflared\.exe/)
  assert.match(nsis, /File "\.\.\\package\.json"/)
  assert.match(nsis, /File "install\.ps1"/)
  assert.match(nsis, /OutFile "\.\.\\dist\\dsh-cf-ztna-helper-windows-x64-setup\.exe"/)
  assert.match(nsis, /OutFile "\.\.\\dist\\dsh-cf-ztna-helper-windows-x86-setup\.exe"/)
  assert.match(nsis, /dsh-cf-ztna-helper-windows-x64-setup\.exe/)
  assert.match(nsis, /dsh-cf-ztna-helper-windows-x86-setup\.exe/)
})

test('bootstrap.ps1 avoids PowerShell parser hazards fixed for Windows', () => {
  const bootstrap = read('./bootstrap.ps1')
  assert.doesNotMatch(bootstrap, /\$asset:/)
  assert.match(bootstrap, /\$\{asset\}:/)
  assert.doesNotMatch(bootstrap, /\$isWindows\b/)
  assert.match(bootstrap, /\$onWindows\b/)
})

test('release workflow builds and uploads Windows self-extracting installers', () => {
  const workflow = read('./.github/workflows/release.yml')
  assert.match(workflow, /windows-installer:/)
  assert.match(workflow, /cloudflared-windows-amd64\.exe/)
  assert.match(workflow, /cloudflared-windows-386\.exe/)
  assert.match(workflow, /6957105acaf646bd45a85f651057bde93738a7124dc41d6324f8abfe530a7264/)
  assert.match(workflow, /017709a6d7e6bebb1e6691a0e856002a78ba1431531a31495ce85a04c69305b1/)
  assert.match(workflow, /makensis/)
  assert.match(workflow, /NSIS\\makensis\.exe/)
  assert.match(workflow, /choco install nsis --version=3\.10 -y --no-progress/)
  assert.match(workflow, /Dry-run bootstrap\.ps1/)
  assert.match(workflow, /Dry-run Windows installer setup script/)
  assert.match(workflow, /needs: \[prepare, build, windows-installer\]/)
})

test('README and AGENTS document pins, telemetry, and the companion no-telemetry repo', () => {
  const readme = read('./README.md')
  const agents = read('./AGENTS.md')
  assert.match(readme, /https:\/\/github\.com\/Kinsman4249\/dsh-no-telemetry/)
  assert.match(agents, /https:\/\/github\.com\/Kinsman4249\/dsh-no-telemetry/)
  assert.match(readme, /DSH_TELEMETRY_DISABLED/)
  assert.match(readme, /DSH_TELEMETRY_MODE/)
  assert.match(readme, /Sentry/)
  assert.match(readme, /cloudflared#1298/)
  assert.match(readme, /52b4da23b4df0077a72bcf1ca2f7f6228c55bc58c59e47db7a84ae1508de1a6fb4103853ef959a96660f68f0e3b7bf1a7cc332106f3ba89fcc64717ee736d154/)
  assert.match(readme, /Pinned components/)
  assert.match(readme, /Cloudflare ZTNA Helper/)
  assert.match(readme, /Connect in three steps/)
  assert.match(readme, /Third-party attribution/)
  assert.doesNotMatch(readme, /\bfork\b/i)
  assert.match(agents, /Apache-2\.0/)
  assert.match(agents, /Sentry/)
  assert.doesNotMatch(readme, /<\/?[A-Za-z][A-Za-z0-9-]*(?:\s[^>]*)?>/)
  assert.doesNotMatch(readme, /[\u2014\u2018\u2019\u201C\u201D\u{1F300}-\u{1FAFF}\u2600-\u27BF\u2B00-\u2BFF]/u)
})

test('plugin friendly name and descriptions match package and locale metadata', () => {
  const pkg = JSON.parse(read('./package.json'))
  const locale = JSON.parse(read('./locale/en.json'))
  assert.equal(locale.meta.title, 'Cloudflare ZTNA Helper')
  assert.equal(locale.meta.description, pkg.description)
  assert.match(pkg.description, /^Cloudflare ZTNA Helper for DeepSeek Harness:/)
  assert.doesNotMatch(pkg.description, /\bfork\b/i)
  assert.ok(pkg.exports['./locale/*.json'] === './locale/*.json')
  assert.ok(pkg.files.includes('locale'))
})

test('icon combines the Cloudflare and DeepSeek marks with the shielded arrow overlay', () => {
  const icon = read('./icon.svg')
  assert.match(icon, /M16\.5088 16\.8447/)
  assert.match(icon, /M23\.748 4\.651/)
  assert.match(icon, /fill="#F6821F" d="M16\.5088 16\.8447/)
  assert.match(icon, /fill="#000000" d="M23\.748 4\.651/)
  assert.match(icon, /<rect width="48" height="48" fill="#ffffff"\/>/)
  assert.match(icon, /clip-path="url\(#left-half\)"/)
  assert.match(icon, /clip-path="url\(#right-half\)"/)
  assert.match(icon, /F6821F/)
  assert.match(icon, /clip-path="url\(#left-half\)" filter="url\(#shield-shadow\)"/)
  assert.match(icon, /clip-path="url\(#right-half\)" filter="url\(#shield-shadow\)"/)
  assert.match(icon, /fill="none" stroke="#000000" stroke-width="3"/)
  assert.match(icon, /fill="none" stroke="#F6821F" stroke-width="3"/)
  assert.match(icon, /filter id="shield-shadow"/)
  assert.match(icon, /feDropShadow/)
})

test('client empty state renders the first-ZTNA onboarding flow', () => {
  const client = read('./lib/client.js')
  assert.match(client, /function FirstZtnaOnboarding/)
  assert.match(client, /\/cloudflare-onboarding/)
  assert.match(client, /\/cloudflare-login/)
  assert.match(client, /Connect your first Cloudflare Access protected endpoint/)
  assert.match(client, /No providers are configured yet/)
  assert.match(client, /providerKeys\.length === 0/)
  assert.match(client, /h\(FirstZtnaOnboarding, \{ isZh \}\)/)
})

test('client renders the background Cloudflare sign-in notice and wires explicit start/dismiss', () => {
  const client = read('./lib/client.js')
  assert.match(client, /function AuthPromptCard/)
  assert.match(client, /Cloudflare Access sign-in needed/)
  assert.match(client, /Start Cloudflare Access sign-in/)
  assert.match(client, /\/cloudflare-prompt-dismiss/)
  assert.match(client, /authPrompt/)
  assert.match(client, /h\(AuthPromptCard, \{/)
  const plugin = read('./plugin/llm-pi-ai.mjs')
  assert.match(plugin, /function ensureCloudflareSignIn/)
  assert.match(plugin, /login-confirmation-required/)
  assert.match(plugin, /\/cloudflare-prompt-dismiss/)
  assert.match(plugin, /authPrompt: authPromptSnapshot\(\)/)
})

test('package test script runs the regression suite and includes Windows files', () => {
  const pkg = JSON.parse(read('./package.json'))
  assert.match(pkg.scripts.test, /node test-regression\.mjs/)
  assert.ok(pkg.files.includes('windows'))
})
