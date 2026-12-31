/**
 * Cloudflare Access (ZTNA) helpers for dsh-cf-ztna-helper.
 *
 * ZTNA-only: these helpers act on an observed Cloudflare Access challenge or
 * on a provider the plugin already knows is ZTNA. Plain OpenAI-compatible
 * endpoints never emit the Cloudflare markers, so they are never touched.
 *
 * The module is self-contained (only Node built-ins) so the legacy installer
 * can copy it next to plugin/llm-pi-ai.mjs.
 */
import { spawn as nodeSpawn, spawnSync as nodeSpawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import {
  closeSigninBrowserForHostname,
  detectSigninBrowser,
  launchSigninBrowser,
  suppressedBrowserEnvironment,
} from './signin-browser.mjs'

// Pinned cloudflared release. Cloudflare does not publish a checksums file
// (cloudflare/cloudflared issue #1617), so integrity is verified against the
// release asset digests pinned below. Do not use the .deb/.rpm/.msi assets.
export const CLOUDFLARED_VERSION = '2026.12.2'
export const CLOUDFLARED_DOWNLOAD_BASE = 'https://github.com/cloudflare/cloudflared/releases/download'
export const CLOUDFLARED_LOGIN_TIMEOUT_MS = 30 * 60 * 1000
export const CLOUDFLARED_LOGIN_URL_TIMEOUT_MS = 20 * 1000
export const CLOUDFLARED_LOGIN_CANCEL_TIMEOUT_MS = 1500

export const CLOUDFLARED_ASSETS = Object.freeze({
  'darwin/arm64': Object.freeze({
    asset: 'cloudflared-darwin-arm64.tgz',
    sha256: '9a01239dc2fbdb1af4b7ea7230db612069ae2e6a2ca4466ee70e18b04b7156e3',
    archive: 'tgz',
  }),
  'darwin/x64': Object.freeze({
    asset: 'cloudflared-darwin-amd64.tgz',
    sha256: 'f64432dc7b116f78f70853900cc2bb2fd8bc2d9b38acd704b23dcdce2cacfa97',
    archive: 'tgz',
  }),
  'linux/x64': Object.freeze({
    asset: 'cloudflared-linux-amd64',
    sha256: '758796d8fdea3c095a6899865e50a7a80b99d12d63a6e0e881ac14dcb1da51c2',
    archive: undefined,
  }),
  'linux/arm64': Object.freeze({
    asset: 'cloudflared-linux-arm64',
    sha256: '4dcab96c353485a9b7f3919c2762f2875560553469460c821a696b6f16e2d947',
    archive: undefined,
  }),
  'linux/arm': Object.freeze({
    asset: 'cloudflared-linux-arm',
    sha256: 'e175a36a85d351d0eb2078bd1f7b7b1ce65330644ab85ce30849244f4eb60010',
    archive: undefined,
  }),
  'linux/ia32': Object.freeze({
    asset: 'cloudflared-linux-386',
    sha256: 'ebd67ce26bd6853563b4c1d54ab08f9a48dae125a5de07fd3274c9e1dccc85a2',
    archive: undefined,
  }),
  'win32/x64': Object.freeze({
    asset: 'cloudflared-windows-amd64.exe',
    sha256: '6957105acaf646bd45a85f651057bde93738a7124dc41d6324f8abfe530a7264',
    archive: undefined,
  }),
  'win32/ia32': Object.freeze({
    asset: 'cloudflared-windows-386.exe',
    sha256: '017709a6d7e6bebb1e6691a0e856002a78ba1431531a31495ce85a04c69305b1',
    archive: undefined,
  }),
})

const ACCESS_HOST_RE = /\.cloudflareaccess\.com$/i
const ACCESS_PATH_RE = /\/cdn-cgi\/access\//i
const CLOUDFLARE_ACCESS_CHALLENGE_RE = /^\s*cloudflare-access\b/i

function textOf(value) {
  if (typeof value === 'string') return value
  if (value === undefined || value === null) return ''
  return String(value)
}

export function expandHome(value, env = process.env) {
  const home = env?.USERPROFILE || env?.HOME || os.homedir()
  if (value === '~') return home
  if (value.startsWith('~/') || value.startsWith('~\\')) return path.join(home, value.slice(2))
  return value
}

export function globRegex(base) {
  let pattern = ''
  for (const ch of base) {
    if (ch === '*') pattern += '.*'
    else if (ch === '?') pattern += '.'
    else if ('\\^$+?.()|{}[]'.includes(ch)) pattern += '\\' + ch
    else pattern += ch
  }
  return new RegExp('^' + pattern + '$')
}

export function newestAccessTokenFile(glob) {
  const expanded = expandHome(glob)
  const dir = path.dirname(expanded)
  const regex = globRegex(path.basename(expanded))
  let names
  try {
    names = fs.readdirSync(dir)
  } catch {
    return undefined
  }
  let newest
  for (const name of names) {
    if (!regex.test(name)) continue
    const candidate = path.join(dir, name)
    try {
      const stat = fs.statSync(candidate)
      if (!stat.isFile()) continue
      if (newest === undefined || stat.mtimeMs > newest.mtimeMs) newest = { path: candidate, mtimeMs: stat.mtimeMs }
    } catch {
      // Ignore a token file that disappears while being scanned.
    }
  }
  return newest?.path
}

export function decodeJwtPayload(token) {
  const parts = String(token).split('.')
  if (parts.length !== 3) throw new Error('not a JWT')
  return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'))
}

export function readAccessTokenFromFile(file) {
  const raw = fs.readFileSync(file, 'utf8').trim()
  let token = raw
  try {
    const parsed = JSON.parse(raw)
    if (parsed !== null && typeof parsed === 'object' && typeof parsed.token === 'string') token = parsed.token.trim()
  } catch {
    // A raw JWT file is also accepted.
  }
  return token
}

function headerValue(headers, name) {
  if (headers === undefined || headers === null) return ''
  if (typeof headers.get === 'function') {
    try {
      const value = headers.get(name)
      if (value !== undefined && value !== null) return textOf(value)
      // Some minimal header objects expose only get() but not case folding.
      if (typeof headers.forEach === 'function') {
        let found = ''
        headers.forEach((v, k) => {
          if (String(k).toLowerCase() === name.toLowerCase()) found = textOf(v)
        })
        return found
      }
      return ''
    } catch {
      return ''
    }
  }
  if (typeof headers !== 'object') return ''
  const wanted = name.toLowerCase()
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() !== wanted) continue
    const value = headers[key]
    return Array.isArray(value) ? value.map(textOf).join(', ') : textOf(value)
  }
  return ''
}

export function hostnameFromChallengeUrl(urlString) {
  if (typeof urlString !== 'string' || urlString.trim().length === 0) return undefined
  try {
    const parsed = new URL(urlString.trim())
    if (!ACCESS_HOST_RE.test(parsed.hostname) || !ACCESS_PATH_RE.test(parsed.pathname)) return undefined
    // Verified live shape: https://<team>.cloudflareaccess.com/cdn-cgi/access/login/<protected-host>?...
    const match = /\/cdn-cgi\/access\/login\/([^/]+)/i.exec(parsed.pathname)
    if (match !== null) {
      let value = match[1]
      try {
        value = decodeURIComponent(value)
      } catch {
        // Keep the raw path segment when it is not valid percent encoding.
      }
      return value.toLowerCase()
    }
    for (const key of ['host', 'hostname', 'host_name', 'redirect_host']) {
      const value = parsed.searchParams.get(key)
      if (typeof value === 'string' && value.length > 0) return value.toLowerCase()
    }
    const meta = parsed.searchParams.get('meta')
    if (meta !== null && meta.length > 0) {
      try {
        const parts = meta.split('.')
        if (parts.length >= 2) {
          const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'))
          if (typeof payload?.hostname === 'string' && payload.hostname.length > 0) return payload.hostname.toLowerCase()
        }
      } catch {
        // A malformed meta token is not fatal; other markers may carry the host.
      }
    }
    return undefined
  } catch {
    return undefined
  }
}

export function hostnameFromWwwAuth(wwwAuth) {
  if (typeof wwwAuth !== 'string') return undefined
  // Live shape: Cloudflare-Access resource_metadata="https://<host>/.well-known/..."
  const match = /https?:\/\/[^\s"',;]+/i.exec(wwwAuth)
  if (match === null) return undefined
  try {
    const parsed = new URL(match[0])
    if (ACCESS_HOST_RE.test(parsed.hostname)) {
      const fromChallenge = hostnameFromChallengeUrl(match[0])
      if (fromChallenge !== undefined) return fromChallenge
    }
    return parsed.hostname.toLowerCase() || undefined
  } catch {
    return undefined
  }
}

export function hostnameFromLoginUrl(loginUrl) {
  if (typeof loginUrl !== 'string' || loginUrl.trim().length === 0) return undefined
  try {
    const parsed = new URL(loginUrl.trim())
    return parsed.hostname.toLowerCase() || undefined
  } catch {
    return undefined
  }
}

/**
 * Detect Cloudflare Access challenge markers on a fetch Response-like object.
 * Accepts a real Response (headers.get) or a plain headers object.
 */
export function detectCloudflareAccessChallenge(response) {
  if (response === undefined || response === null) return undefined
  const location = headerValue(response.headers, 'location').trim()
  const wwwAuth = headerValue(response.headers, 'www-authenticate').trim()
  const url = typeof response.url === 'string' ? response.url.trim() : ''

  let locationHit = false
  if (location.length > 0) {
    try {
      const parsed = new URL(location)
      locationHit = ACCESS_HOST_RE.test(parsed.hostname) && ACCESS_PATH_RE.test(parsed.pathname)
    } catch {
      locationHit = /^https?:\/\/[^\s/]+\.cloudflareaccess\.com\/cdn-cgi\/access\//i.test(location)
    }
  }

  const wwwAuthHit = CLOUDFLARE_ACCESS_CHALLENGE_RE.test(wwwAuth)

  let urlHit = false
  if (url.length > 0) {
    try {
      const parsed = new URL(url)
      urlHit = ACCESS_HOST_RE.test(parsed.hostname) && ACCESS_PATH_RE.test(parsed.pathname)
    } catch {
      urlHit = /\.cloudflareaccess\.com\/cdn-cgi\/access\//i.test(url)
    }
  }

  if (!locationHit && !wwwAuthHit && !urlHit) return undefined
  const kind = locationHit ? 'redirect' : wwwAuthHit ? 'www-authenticate' : 'final-url'
  const hostname = (locationHit ? hostnameFromChallengeUrl(location) : undefined)
    ?? (urlHit ? hostnameFromChallengeUrl(url) : undefined)
    ?? (wwwAuthHit ? hostnameFromWwwAuth(wwwAuth) : undefined)

  return {
    kind,
    ...(location.length > 0 ? { location } : {}),
    ...(wwwAuth.length > 0 ? { wwwAuth } : {}),
    ...(url.length > 0 ? { url } : {}),
    ...(hostname !== undefined ? { hostname } : {}),
  }
}

/**
 * Derive the ZTNA auth material from a provider baseURL. Name-agnostic.
 */
export function ztnaFromBaseURL(baseURL) {
  if (typeof baseURL !== 'string' || baseURL.trim().length === 0) return undefined
  let parsed
  try {
    parsed = new URL(baseURL.trim())
  } catch {
    return undefined
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined
  const hostname = parsed.hostname.toLowerCase()
  if (hostname.length === 0) return undefined
  return {
    hostname,
    loginUrl: `https://${hostname}`,
    tokenGlob: `~/.cloudflared/${hostname}-*-token`,
  }
}

/**
 * Read the newest cloudflared token file for a hostname, validate the JWT exp
 * (reject tokens expiring within 30s), and return the Cookie header value.
 * Error messages name the hostname/login URL and never include token values.
 */
export function cookieForHostname(hostname, cookieName = 'CF_Authorization', tokenGlob) {
  const host = typeof hostname === 'string' && hostname.trim().length > 0 ? hostname.trim() : undefined
  if (host === undefined) throw new Error('Cloudflare Access hostname is required; start sign-in from Model Extensions.')
  const glob = typeof tokenGlob === 'string' && tokenGlob.trim().length > 0
    ? tokenGlob.trim()
    : `~/.cloudflared/${host}-*-token`
  const file = newestAccessTokenFile(glob)
  if (file === undefined) {
    throw new Error(`No Cloudflare Access token for ${host}; sign in from Model Extensions.`)
  }
  let token
  try {
    token = readAccessTokenFromFile(file)
  } catch (error) {
    throw new Error(`Could not read the Cloudflare Access token for ${host}: ${error instanceof Error ? error.message : String(error)}; sign in from Model Extensions.`)
  }
  let payload
  try {
    payload = decodeJwtPayload(token)
  } catch {
    throw new Error(`Cloudflare Access token for ${host} is not a valid JWT; sign in from Model Extensions.`)
  }
  const exp = typeof payload?.exp === 'number' ? payload.exp : undefined
  if (exp === undefined || exp <= Math.floor(Date.now() / 1000) + 30) {
    throw new Error(`Cloudflare Access token for ${host} is expired or has no expiry; sign in from Model Extensions.`)
  }
  return `${cookieName}=${token}`
}

export function sha256Hex(buffer) {
  const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer)
  return crypto.createHash('sha256').update(bytes).digest('hex')
}

export function verifySha256(buffer, expected, label = 'download') {
  const actual = sha256Hex(buffer)
  const wanted = String(expected).toLowerCase()
  if (actual !== wanted) {
    throw new Error(`SHA-256 mismatch for ${label}: expected ${wanted}, got ${actual}; aborting`)
  }
  return actual
}

export function cloudflaredAssetFor(platform = process.platform, arch = process.arch) {
  const normalizedArch = arch === 'x86' ? 'ia32' : arch
  const spec = CLOUDFLARED_ASSETS[`${platform}/${normalizedArch}`]
  if (spec === undefined) return undefined
  return {
    ...spec,
    platform,
    arch: normalizedArch,
    url: `${CLOUDFLARED_DOWNLOAD_BASE}/${CLOUDFLARED_VERSION}/${spec.asset}`,
  }
}

/**
 * Extract the cloudflared binary from the darwin .tgz release asset. A small
 * tar reader is used instead of an external tar binary so it works on every OS.
 */
export function extractCloudflaredFromTgz(tgzBuffer) {
  let tar
  try {
    tar = zlib.gunzipSync(Buffer.isBuffer(tgzBuffer) ? tgzBuffer : Buffer.from(tgzBuffer))
  } catch (error) {
    throw new Error(`Could not gunzip the cloudflared archive: ${error instanceof Error ? error.message : String(error)}`)
  }
  let offset = 0
  let pendingName
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512)
    if (header.every((byte) => byte === 0)) break
    const rawName = header.subarray(0, 100).toString('utf8').replace(/\0.*$/, '')
    const sizeText = header.subarray(124, 136).toString('utf8').replace(/\0.*$/, '').trim()
    const size = sizeText.length > 0 ? parseInt(sizeText, 8) : 0
    const type = String.fromCharCode(header[156] || 48)
    const dataStart = offset + 512
    const data = tar.subarray(dataStart, dataStart + size)
    if (type === 'L') {
      // GNU long name: the data block holds the next entry's full path.
      pendingName = data.toString('utf8').replace(/\0.*$/, '')
      offset = dataStart + Math.ceil(size / 512) * 512
      continue
    }
    const entryName = pendingName ?? rawName
    pendingName = undefined
    const base = entryName.replace(/\\/g, '/').split('/').pop()
    if ((type === '0' || type === '\0' || type === '7') && base === 'cloudflared') {
      return Buffer.from(data)
    }
    offset = dataStart + Math.ceil(size / 512) * 512
  }
  throw new Error('cloudflared binary not found in the darwin tgz archive')
}

/**
 * Download the pinned cloudflared asset, verify its SHA-256 before installing,
 * and cache it under ~/.dsh/cache/cloudflared/<version>/. No system changes.
 */
export async function downloadCloudflared({
  platform = process.platform,
  arch = process.arch,
  env = process.env,
  logger,
  fetch: fetchImpl = globalThis.fetch,
  cacheDir,
} = {}) {
  const spec = cloudflaredAssetFor(platform, arch)
  if (spec === undefined) {
    throw new Error(`No pinned cloudflared ${CLOUDFLARED_VERSION} asset for ${platform}/${arch}`)
  }
  const dir = typeof cacheDir === 'string' && cacheDir.length > 0
    ? cacheDir
    : path.join(expandHome('~/.dsh/cache/cloudflared', env), CLOUDFLARED_VERSION)
  const binaryName = platform === 'win32' ? 'cloudflared.exe' : 'cloudflared'
  const binaryPath = path.join(dir, binaryName)
  const markerPath = path.join(dir, '.verified')

  try {
    if (fs.existsSync(binaryPath) && fs.existsSync(markerPath) && fs.readFileSync(markerPath, 'utf8').trim() === spec.sha256) {
      return binaryPath
    }
  } catch {
    // A broken cache entry falls through to a fresh verified download.
  }

  if (typeof fetchImpl !== 'function') throw new Error('cloudflared download requires a fetch implementation')
  const response = await fetchImpl(spec.url, { redirect: 'follow' })
  if (response === undefined || response === null || response.ok === false || (typeof response.status === 'number' && response.status >= 400)) {
    const status = response?.status ?? 'unknown'
    throw new Error(`cloudflared download failed: HTTP ${status} from ${spec.url}`)
  }
  const bytes = Buffer.from(await response.arrayBuffer())
  verifySha256(bytes, spec.sha256, spec.asset)
  const binaryBytes = spec.archive === 'tgz' ? extractCloudflaredFromTgz(bytes) : bytes

  fs.mkdirSync(dir, { recursive: true })
  const tempPath = `${binaryPath}.tmp-${process.pid}-${Date.now()}`
  fs.writeFileSync(tempPath, binaryBytes, { mode: platform === 'win32' ? 0o666 : 0o755 })
  if (platform !== 'win32') {
    try {
      fs.chmodSync(tempPath, 0o755)
    } catch {
      // Best effort: the write mode already requested 0o755 on POSIX.
    }
  }
  if (platform === 'win32' && fs.existsSync(binaryPath)) {
    fs.unlinkSync(binaryPath)
  }
  fs.renameSync(tempPath, binaryPath)
  fs.writeFileSync(markerPath, `${spec.sha256}\n`)
  logger?.info?.(`dsh-cf-ztna-helper: downloaded verified cloudflared ${CLOUDFLARED_VERSION} (${spec.asset}) to ${binaryPath}`)
  return binaryPath
}

/**
 * Return the verified cached cloudflared binary when present, without
 * downloading anything. The tunnel check uses this to reflect an
 * auto-downloaded binary that is not on PATH.
 */
export function cachedCloudflaredPath({
  platform = process.platform,
  arch = process.arch,
  env = process.env,
  cacheDir,
} = {}) {
  const spec = cloudflaredAssetFor(platform, arch)
  if (spec === undefined) return undefined
  const dir = typeof cacheDir === 'string' && cacheDir.length > 0
    ? cacheDir
    : path.join(expandHome('~/.dsh/cache/cloudflared', env), CLOUDFLARED_VERSION)
  const binaryName = platform === 'win32' ? 'cloudflared.exe' : 'cloudflared'
  const binaryPath = path.join(dir, binaryName)
  const markerPath = path.join(dir, '.verified')
  try {
    if (fs.existsSync(binaryPath) && fs.existsSync(markerPath) && fs.readFileSync(markerPath, 'utf8').trim() === spec.sha256) {
      return binaryPath
    }
  } catch {
    // A broken cache entry is treated as absent.
  }
  return undefined
}

function defaultCloudflaredProbe(platform) {
  if (platform === 'win32') {
    const result = nodeSpawnSync('cmd', ['/c', 'where', 'cloudflared'], { encoding: 'utf8', timeout: 2000 })
    const first = (result.stdout || '').trim().split(/\r?\n/)[0]
    return first || undefined
  }
  const result = nodeSpawnSync('sh', ['-c', 'command -v cloudflared'], { encoding: 'utf8', timeout: 2000 })
  const found = (result.stdout || '').trim()
  return found || undefined
}

/**
 * Find an installed cloudflared binary using platform-aware candidates and a
 * PATH probe. `probe` is injectable so tests never spawn a shell.
 */
export function findCloudflared({
  cloudflaredPath,
  platform = process.platform,
  env = process.env,
  existsSync = fs.existsSync,
  probe = defaultCloudflaredProbe,
} = {}) {
  const candidates = []
  if (typeof cloudflaredPath === 'string' && cloudflaredPath.trim().length > 0) candidates.push(cloudflaredPath.trim())
  if (platform === 'darwin') {
    candidates.push('/Applications/Cloudflared.app/Contents/MacOS/cloudflared')
    candidates.push(expandHome('~/.local/bin/cloudflared', env))
    candidates.push('/opt/homebrew/bin/cloudflared')
    candidates.push('/usr/local/bin/cloudflared')
    candidates.push('/usr/bin/cloudflared')
  } else if (platform === 'win32') {
    const userProfile = env.USERPROFILE || env.HOME || os.homedir()
    candidates.push(path.join(userProfile, '.local', 'bin', 'cloudflared.exe'))
    const localAppData = env.LOCALAPPDATA || env.APPDATA || path.join(userProfile, 'AppData', 'Local')
    candidates.push(path.join(localAppData, 'Programs', 'dsh-cf-ztna-helper', 'cloudflared.exe'))
    candidates.push(path.join(localAppData, 'dsh-cf-ztna-helper', 'cloudflared.exe'))
    candidates.push(path.join(localAppData, 'Programs', 'cloudflared', 'cloudflared.exe'))
    candidates.push('C:\\Program Files\\Cloudflare\\Cloudflared\\cloudflared.exe')
    candidates.push('C:\\Program Files (x86)\\Cloudflare\\Cloudflared\\cloudflared.exe')
    if (env.ProgramFiles) candidates.push(path.join(env.ProgramFiles, 'Cloudflare', 'Cloudflared', 'cloudflared.exe'))
    if (env['ProgramFiles(x86)']) candidates.push(path.join(env['ProgramFiles(x86)'], 'Cloudflare', 'Cloudflared', 'cloudflared.exe'))
  } else {
    // Linux and other POSIX platforms.
    candidates.push(expandHome('~/.local/bin/cloudflared', env))
    candidates.push('/usr/local/bin/cloudflared')
    candidates.push('/usr/bin/cloudflared')
    candidates.push('/snap/bin/cloudflared')
  }
  for (const candidate of candidates) {
    if (candidate && existsSync(candidate)) return candidate
  }
  let found
  try {
    found = probe(platform)
  } catch {
    found = undefined
  }
  if (typeof found === 'string') {
    const trimmed = found.trim()
    if (trimmed.length > 0 && existsSync(trimmed)) return trimmed
  }
  return undefined
}

/**
 * Resolve cloudflared and report whether it was found installed or downloaded
 * into the plugin cache.
 */
export async function resolveCloudflaredInfo({
  cloudflaredPath,
  logger,
  platform = process.platform,
  arch = process.arch,
  env = process.env,
  existsSync = fs.existsSync,
  probe,
  fetch: fetchImpl,
  cacheDir,
  autoDownload = true,
} = {}) {
  const found = findCloudflared({
    cloudflaredPath,
    platform,
    env,
    existsSync,
    ...(probe !== undefined ? { probe } : {}),
  })
  if (found !== undefined) return { path: found, source: 'installed' }
  if (!autoDownload) return undefined
  try {
    const downloaded = await downloadCloudflared({
      platform,
      arch,
      env,
      logger,
      ...(fetchImpl !== undefined ? { fetch: fetchImpl } : {}),
      ...(cacheDir !== undefined ? { cacheDir } : {}),
    })
    return downloaded === undefined ? undefined : { path: downloaded, source: 'downloaded' }
  } catch (error) {
    logger?.warn?.(`dsh-cf-ztna-helper: cloudflared auto-download failed: ${error instanceof Error ? error.message : String(error)}`)
    return undefined
  }
}

/**
 * Resolve cloudflared: installed binary first, verified auto-download fallback.
 */
export async function resolveCloudflared(options = {}) {
  return (await resolveCloudflaredInfo(options))?.path
}

const BROWSER_CANDIDATES = [
  'brave',
  'brave-browser',
  'chromium',
  'chromium-browser',
  'google-chrome',
  'google-chrome-stable',
  'microsoft-edge',
  'firefox',
]

function shellQuote(value) {
  const text = String(value)
  if (text.length > 0 && !/[\s"'&|<>()]/.test(text)) return text
  return `"${text.replace(/"/g, '\\"')}"`
}

/**
 * Build the manual command with the actual resolved binary path. When the
 * plugin downloaded cloudflared into its cache, bare `cloudflared` is not on
 * PATH and would fail in the user's shell.
 *
 * On Linux, cloudflared opens the browser through xdg-open, which honors
 * BROWSER. If the inherited BROWSER is invalid, include the repaired browser
 * in the manual command so copying it into a shell still opens a window.
 */
export function manualLoginCommand(binary, loginUrl, {
  env = process.env,
  platform = process.platform,
  spawnSync = nodeSpawnSync,
  existsSync = fs.existsSync,
} = {}) {
  const executable = typeof binary === 'string' && binary.trim().length > 0 ? binary.trim() : 'cloudflared'
  const base = `${shellQuote(executable)} access login ${shellQuote(loginUrl)}`
  if (platform === 'darwin' || platform === 'win32') return base
  const repaired = loginEnvironment({ env, platform, spawnSync, existsSync })
  if (repaired.note === undefined || typeof repaired.env.BROWSER !== 'string') return base
  return `BROWSER=${shellQuote(repaired.env.BROWSER)} ${base}`
}

function binaryNote(binary, source) {
  if (source !== 'downloaded') return undefined
  return `cloudflared was not found on PATH or in the known install locations; the plugin downloaded it to ${binary}.`
}

function commandExists(command, { spawnSync = nodeSpawnSync, existsSync = fs.existsSync } = {}) {
  const text = String(command).trim()
  if (text.length === 0) return undefined
  if (text.includes('/') || text.includes('\\')) {
    if (!existsSync(text)) return undefined
    // existsSync is not enough: a BROWSER path that is not executable fails
    // inside xdg-open even though the file exists.
    try {
      fs.accessSync(text, fs.constants.X_OK)
      return text
    } catch {
      return undefined
    }
  }
  try {
    const result = spawnSync('sh', ['-c', 'command -v "$1"', 'sh', text], { encoding: 'utf8', timeout: 2000 })
    const found = (result.stdout || '').trim().split(/\r?\n/)[0]
    return found && found.length > 0 ? found : undefined
  } catch {
    return undefined
  }
}

/**
 * xdg-open reads the BROWSER environment variable on Linux. A BROWSER value
 * naming a missing command (for example an uninstalled browser wrapper) makes
 * cloudflared's browser launch fail even when a real browser is installed.
 * Repair only an invalid BROWSER for the sign-in child; a valid or empty value
 * is left alone.
 */
export function loginEnvironment({
  env = process.env,
  platform = process.platform,
  spawnSync = nodeSpawnSync,
  existsSync = fs.existsSync,
  logger,
} = {}) {
  const child = { ...env }
  if (platform === 'darwin' || platform === 'win32') return { env: child }
  const rawBrowser = typeof env.BROWSER === 'string' ? env.BROWSER.trim() : ''
  if (rawBrowser.length === 0) return { env: child }
  const entries = rawBrowser.split(':').map(entry => entry.trim()).filter(Boolean)
  for (const entry of entries) {
    const command = entry.replace(/%s/g, '').trim().split(/\s+/)[0]
    if (commandExists(command, { spawnSync, existsSync }) !== undefined) return { env: child }
  }
  for (const candidate of BROWSER_CANDIDATES) {
    const found = commandExists(candidate, { spawnSync, existsSync })
    if (found === undefined) continue
    child.BROWSER = found
    // xdg-open ignores BROWSER when XDG_CURRENT_DESKTOP names a desktop such
    // as GNOME, KDE, or XFCE. Force its generic dispatcher so the repaired
    // browser can be used instead of a DE-specific opener. This only affects
    // the cloudflared child.
    child.XDG_CURRENT_DESKTOP = 'X-Generic'
    const note = `BROWSER "${rawBrowser}" is not executable; using "${found}" to open the Cloudflare Access sign-in page.`
    logger?.warn?.(`dsh-cf-ztna-helper: ${note}`)
    return { env: child, note }
  }
  delete child.BROWSER
  const note = `BROWSER "${rawBrowser}" is not executable and no fallback browser was found; the sign-in page may not open automatically.`
  logger?.warn?.(`dsh-cf-ztna-helper: ${note}`)
  return { env: child, note }
}

/**
 * launchctl service check. This feature is macOS-only; other platforms return a
 * skipped result without spawning launchctl.
 */
export function cloudflaredServiceStatus({
  platform = process.platform,
  spawnSync = nodeSpawnSync,
  existsSync = fs.existsSync,
  getuid = () => (typeof process.getuid === 'function' ? process.getuid() : os.userInfo().uid),
} = {}) {
  if (platform !== 'darwin') {
    return { running: false, detail: `launch agent check is macOS-only; skipped on ${platform}` }
  }
  const uid = getuid()
  const label = 'com.cloudflare.cloudflared'
  const launchctl = existsSync('/bin/launchctl') ? '/bin/launchctl' : 'launchctl'
  const result = spawnSync(launchctl, ['print', `gui/${uid}/${label}`], { encoding: 'utf8', timeout: 3000 })
  if (result.error !== undefined) {
    return { running: false, detail: `launchctl check failed: ${result.error.message}` }
  }
  if (result.status !== 0) {
    const message = (result.stderr || result.stdout || 'launch agent not loaded').trim().split('\n')[0]
    return { running: false, detail: message || `${label} launch agent is not loaded` }
  }
  const running = /state = running/.test(result.stdout || '')
  return { running, detail: running ? `${label} launch agent is running` : `${label} launch agent exists but is not running` }
}

const loginLocks = new Map()
let signInBlockProvider = () => ({ blocked: false })

/**
 * local-signout registers its fail-closed state here so every sign-in path,
 * including direct service calls, is blocked while cleanup is running or
 * incomplete.
 */
export function setSignInBlockProvider(provider) {
  if (typeof provider === 'function') signInBlockProvider = provider
}

export function signInBlocked() {
  try {
    return signInBlockProvider() ?? { blocked: false }
  } catch {
    return { blocked: false }
  }
}

/**
 * Whether a browser sign-in is currently running for a hostname. Background
 * callers use this to avoid starting a second window or a second prompt.
 */
export function cloudflareLoginRunning(hostname) {
  return typeof hostname === 'string' && loginLocks.has(hostname.trim())
}

export function activeCloudflareLoginCount() {
  return loginLocks.size
}

function attachCompletion(result, completion) {
  Object.defineProperty(result, 'completion', { value: completion, enumerable: false, configurable: true })
  return result
}

function extractLoginUrl(output) {
  const match = /https?:\/\/[^\s"'<>]+/.exec(output)
  if (match === null) return undefined
  return match[0].replace(/[),.;]+$/, '')
}

function signInStartedMessage(hostname, binary, binarySource, browser) {
  const parts = [
    `Cloudflare Access sign-in started for ${hostname} in the isolated ${browser.name} sign-in window.`,
    'Finish signing in in that window, then retry the request. The window closes when sign-in finishes.',
  ]
  const download = binaryNote(binary, binarySource)
  if (download !== undefined) parts.push(download)
  return parts.join(' ')
}

function signInAlreadyRunningMessage(hostname, browser, binary, binarySource) {
  const download = binaryNote(binary, binarySource)
  return `Cloudflare Access sign-in is already running for ${hostname} in the isolated ${browser.name} sign-in window; `
    + 'finish it there, then retry the request.'
    + (download !== undefined ? ` ${download}` : '')
}

function cloudflaredChildExited(child) {
  if (child === undefined || child === null) return true
  if (typeof child.exitCode === 'number') return true
  return child.signalCode !== undefined && child.signalCode !== null
}

function waitForCloudflaredExit(child, timeoutMs) {
  if (cloudflaredChildExited(child)) return Promise.resolve(true)
  if (typeof child?.once !== 'function') return Promise.resolve(false)
  return new Promise((resolve) => {
    let done = false
    const finish = (value) => {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve(value)
    }
    const timer = setTimeout(() => finish(cloudflaredChildExited(child)), timeoutMs)
    timer.unref?.()
    child.once('exit', () => finish(true))
    child.once('error', () => finish(true))
  })
}

function loginExitResult(hostname, code, signal) {
  if (code === 0) {
    return { ok: true, code: 'logged-in', message: `Cloudflare Access sign-in finished for ${hostname}` }
  }
  const detail = signal !== undefined && signal !== null ? `signal ${signal}` : `exit code ${code}`
  return {
    ok: false,
    code: 'login-failed',
    message: `Cloudflare Access sign-in failed for ${hostname} (${detail}); retry sign-in from Model Extensions.`,
  }
}

/**
 * Start the interactive `cloudflared access login <loginUrl>` flow, one window
 * per hostname at a time. Resolves as soon as the login is started with
 * { ok: true, code: 'login-started' } (or 'login-already-running'). The
 * non-enumerable `completion` property resolves later with logged-in,
 * login-failed, spawn-error, or timeout. spawn/fetch/platform/arch and friends
 * are injectable so tests never launch a real browser or download real assets.
 */
export function ensureCloudflareLogin(options = {}) {
  const {
    hostname,
    loginUrl,
    cloudflaredPath,
    logger,
    spawn = nodeSpawn,
    browserSpawn = spawn,
    fetch: fetchImpl,
    platform = process.platform,
    arch = process.arch,
    env = process.env,
    cacheDir,
    homeDir,
    timeoutMs = CLOUDFLARED_LOGIN_TIMEOUT_MS,
    urlTimeoutMs = CLOUDFLARED_LOGIN_URL_TIMEOUT_MS,
    cancelTimeoutMs = CLOUDFLARED_LOGIN_CANCEL_TIMEOUT_MS,
    closeTimeoutMs,
    autoDownload = true,
    probe,
    existsSync = fs.existsSync,
    fsImpl = fs,
    spawnSync: browserSpawnSync = nodeSpawnSync,
    killProcess = (pid, signal) => process.kill(pid, signal),
    browser,
  } = options

  if (typeof hostname !== 'string' || hostname.trim().length === 0) {
    return Promise.resolve({ ok: false, code: 'invalid-hostname', message: 'Cloudflare Access hostname is required' })
  }
  const host = hostname.trim()
  const targetUrl = typeof loginUrl === 'string' && loginUrl.trim().length > 0 ? loginUrl.trim() : `https://${host}`
  const blocked = signInBlocked()
  if (blocked?.blocked) {
    return Promise.resolve({
      ok: false,
      code: blocked.code ?? 'signout-in-progress',
      message: blocked.message ?? 'Local Cloudflare Access sign-out is running or incomplete; finish it in Model Extensions before signing in.',
    })
  }
  const existing = loginLocks.get(host)
  if (existing !== undefined) {
    const browserInfo = existing.browser
    const result = {
      ok: true,
      code: 'login-already-running',
      message: browserInfo !== undefined
        ? signInAlreadyRunningMessage(host, browserInfo, existing.binary, existing.binarySource)
        : `Cloudflare Access sign-in is already starting for ${host}; finish it in the isolated sign-in window, then retry the request.`,
      ...(existing.binary !== undefined ? { binary: existing.binary } : {}),
      ...(existing.binarySource !== undefined ? { binarySource: existing.binarySource } : {}),
      ...(browserInfo !== undefined ? { browser: browserInfo, browserId: browserInfo.id, browserName: browserInfo.name } : {}),
    }
    if (existing.completion !== undefined) attachCompletion(result, existing.completion)
    return Promise.resolve(result)
  }

  // Lock synchronously before any await so concurrent requests cannot launch
  // two browser sign-ins for the same hostname.
  const lock = {
    startedAt: Date.now(),
    completion: undefined,
    child: undefined,
    binary: undefined,
    binarySource: undefined,
    browser: undefined,
    browserId: undefined,
    browserName: undefined,
    canceled: false,
  }
  loginLocks.set(host, lock)

  return (async () => {
    let settled = false
    let completionResolve
    const completion = new Promise((resolve) => { completionResolve = resolve })
    let child
    let timer
    let urlTimer
    let output = ''
    let loggedLoginUrl
    let urlSettled = false
    let resolveUrl
    const urlPromise = new Promise((resolve) => { resolveUrl = resolve })
    const settleUrl = (value) => {
      if (urlSettled) return
      urlSettled = true
      resolveUrl(value)
    }
    let launched = false
    let pendingExit
    const baseCloseOptions = {
      platform,
      env,
      spawnSync: browserSpawnSync,
      killProcess,
      ...(closeTimeoutMs === undefined ? {} : { closeTimeoutMs }),
    }

    const finish = async (result, { killChild = false, closeBrowser = true, closeOverrides = {} } = {}) => {
      if (settled) return { closedBrowser: false, warnings: [], killed: false }
      settled = true
      if (timer !== undefined) clearTimeout(timer)
      if (urlTimer !== undefined) clearTimeout(urlTimer)
      const warnings = []
      let killed = false
      if (killChild && child !== undefined && child !== null && !cloudflaredChildExited(child)) {
        try {
          child.kill?.()
        } catch {
          // Best effort; the lock still clears below.
        }
        killed = true
        const waitMs = closeOverrides.cancelTimeoutMs ?? cancelTimeoutMs
        const exited = await waitForCloudflaredExit(child, waitMs)
        if (!exited) warnings.push(`cloudflared login process for ${host} did not exit within the timeout.`)
      }
      let closedBrowser = false
      if (closeBrowser) {
        try {
          const closed = await closeSigninBrowserForHostname(host, { ...baseCloseOptions, ...closeOverrides })
          closedBrowser = closed.closed
          for (const warning of closed.warnings ?? []) warnings.push(warning)
        } catch (error) {
          warnings.push(`Could not close the isolated sign-in browser for ${host}: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
      if (loginLocks.get(host) === lock) loginLocks.delete(host)
      const fromOutput = extractLoginUrl(output)
      if (fromOutput !== undefined && loggedLoginUrl === undefined) {
        loggedLoginUrl = fromOutput
        logger?.info?.(`dsh-cf-ztna-helper: Cloudflare login URL: ${fromOutput}`)
      }
      if (result.ok) {
        logger?.info?.(`dsh-cf-ztna-helper: Cloudflare sign-in ${result.code} for ${host}`)
      } else {
        logger?.warn?.(`dsh-cf-ztna-helper: Cloudflare sign-in ${result.code} for ${host}: ${result.message ?? ''}`)
      }
      for (const warning of warnings) logger?.warn?.(`dsh-cf-ztna-helper: ${warning}`)
      completionResolve(result)
      return { closedBrowser, warnings, killed }
    }

    lock.cancel = async (cancelOptions = {}) => {
      if (settled) return { loginsCanceled: 0, browsersClosed: 0, warnings: [] }
      lock.canceled = true
      settleUrl({ type: 'canceled' })
      const outcome = await finish(
        {
          ok: false,
          code: 'canceled',
          message: `Cloudflare Access sign-in was canceled for ${host} because local sign-out started.`,
        },
        { killChild: true, closeBrowser: true, closeOverrides: cancelOptions },
      )
      return {
        loginsCanceled: 1,
        browsersClosed: outcome.closedBrowser ? 1 : 0,
        warnings: outcome.warnings,
      }
    }

    const selectedBrowser = browser ?? detectSigninBrowser({ platform, env, existsSync, homeDir })
    if (selectedBrowser === undefined) {
      const message = `Cloudflare Access sign-in for ${host} needs an isolated browser window, but no supported browser was found. `
        + 'Install Microsoft Edge, Google Chrome, or Mozilla Firefox (macOS/Linux: Chrome, Edge, Brave, Firefox) and retry. '
        + 'The plugin does not fall back to the default browser.'
      await finish({ ok: false, code: 'no-isolated-browser', message })
      return { ok: false, code: 'no-isolated-browser', message }
    }
    lock.browser = { id: selectedBrowser.id, name: selectedBrowser.name }
    lock.browserId = selectedBrowser.id
    lock.browserName = selectedBrowser.name
    lock.completion = completion

    const canceledResult = () => ({
      ok: false,
      code: 'canceled',
      message: `Cloudflare Access sign-in was canceled for ${host} because local sign-out started.`,
    })
    if (settled) return canceledResult()

    let resolved
    try {
      resolved = await resolveCloudflaredInfo({
        cloudflaredPath,
        logger,
        platform,
        arch,
        env,
        existsSync,
        probe,
        fetch: fetchImpl,
        cacheDir,
        autoDownload,
      })
    } catch {
      resolved = undefined
    }
    if (settled) return canceledResult()
    const binary = resolved?.path
    const binarySource = resolved?.source
    if (binary === undefined) {
      const message = `cloudflared is not installed on PATH or in the known install locations and could not be downloaded for ${host}; `
        + 'install cloudflared (or set cloudflareAccess.cloudflaredPath) and retry sign-in from Model Extensions.'
      await finish({
        ok: false,
        code: 'no-cloudflared',
        message,
      })
      return { ok: false, code: 'no-cloudflared', message }
    }
    lock.binary = binary
    lock.binarySource = binarySource

    const onOutput = (chunk) => {
      output += String(chunk)
      const fromOutput = extractLoginUrl(output)
      if (fromOutput !== undefined && loggedLoginUrl === undefined) {
        loggedLoginUrl = fromOutput
        logger?.info?.(`dsh-cf-ztna-helper: Cloudflare login URL: ${fromOutput}`)
      }
      if (fromOutput !== undefined && !urlSettled) settleUrl({ type: 'url', url: fromOutput })
    }

    let suppressed
    try {
      suppressed = suppressedBrowserEnvironment({ env, cacheDir, homeDir, fsImpl })
    } catch (error) {
      const message = `Could not prepare the isolated sign-in environment for ${host}: ${error instanceof Error ? error.message : String(error)}`
      await finish({ ok: false, code: 'spawn-error', message })
      return { ok: false, code: 'spawn-error', message }
    }

    try {
      child = spawn(binary, ['access', 'login', targetUrl], {
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: suppressed.env,
        cwd: suppressed.cwd,
      })
    } catch (error) {
      const message = `Could not start cloudflared for ${host}: ${error instanceof Error ? error.message : String(error)}`
      await finish({ ok: false, code: 'spawn-error', message })
      return { ok: false, code: 'spawn-error', message }
    }
    if (child === undefined || child === null) {
      const message = `Could not start cloudflared for ${host}: spawn returned no process`
      await finish({ ok: false, code: 'spawn-error', message })
      return { ok: false, code: 'spawn-error', message }
    }

    lock.child = child
    try {
      child.unref?.()
    } catch {
      // unref is optional for injected fake processes.
    }
    child.stdout?.on?.('data', onOutput)
    child.stderr?.on?.('data', onOutput)
    child.on?.('error', (error) => {
      const result = {
        ok: false,
        code: 'spawn-error',
        message: `cloudflared failed to start for ${host}: ${error instanceof Error ? error.message : String(error)}`,
      }
      if (!urlSettled) {
        settleUrl({ type: 'spawn-error', error })
        return
      }
      if (launched && !settled) void finish(result)
    })
    child.on?.('exit', (code, signal) => {
      if (!urlSettled) {
        settleUrl({ type: 'exit', code, signal })
        return
      }
      if (!launched) {
        pendingExit = { code, signal }
        return
      }
      if (!settled) void finish(loginExitResult(host, code, signal))
    })

    urlTimer = setTimeout(() => settleUrl({ type: 'timeout' }), urlTimeoutMs)
    urlTimer.unref?.()
    const outcome = await urlPromise
    if (outcome.type === 'canceled') {
      const result = canceledResult()
      await finish(result)
      return result
    }
    if (outcome.type === 'timeout') {
      const seconds = Math.max(1, Math.round(urlTimeoutMs / 1000))
      const message = `Cloudflare Access sign-in did not print a login URL within ${seconds} seconds for ${host}; `
        + 'cloudflared login was stopped. Retry sign-in from Model Extensions.'
      await finish({ ok: false, code: 'login-url-timeout', message }, { killChild: true })
      return { ok: false, code: 'login-url-timeout', message }
    }
    if (outcome.type === 'spawn-error') {
      const message = `cloudflared failed to start for ${host}: ${outcome.error instanceof Error ? outcome.error.message : String(outcome.error)}`
      await finish({ ok: false, code: 'spawn-error', message })
      return { ok: false, code: 'spawn-error', message }
    }
    if (outcome.type === 'exit') {
      const result = loginExitResult(host, outcome.code, outcome.signal)
      await finish(result)
      return result
    }

    if (urlTimer !== undefined) clearTimeout(urlTimer)
    const launchedBrowser = launchSigninBrowser({
      hostname: host,
      url: outcome.url,
      browser: selectedBrowser,
      platform,
      env,
      homeDir,
      cacheDir,
      spawn: browserSpawn,
      fsImpl,
      logger,
    })
    if (!launchedBrowser.ok) {
      const message = `Could not open the isolated ${selectedBrowser.name} sign-in window for ${host}: ${launchedBrowser.message}. cloudflared login was stopped.`
      await finish({ ok: false, code: 'browser-launch-error', message }, { killChild: true })
      return { ok: false, code: 'browser-launch-error', message }
    }
    launched = true
    if (pendingExit !== undefined) {
      void finish(loginExitResult(host, pendingExit.code, pendingExit.signal))
    }
    timer = setTimeout(() => {
      const minutes = Math.max(1, Math.round(timeoutMs / 60000))
      void finish({
        ok: false,
        code: 'timeout',
        message: `Cloudflare Access sign-in timed out after ${minutes} minute(s) for ${host}; retry sign-in from Model Extensions.`,
      }, { killChild: true })
    }, timeoutMs)
    timer.unref?.()

    const started = {
      ok: true,
      code: 'login-started',
      message: signInStartedMessage(host, binary, binarySource, selectedBrowser),
      binary,
      binarySource,
      browser: { id: selectedBrowser.id, name: selectedBrowser.name },
      browserId: selectedBrowser.id,
      browserName: selectedBrowser.name,
    }
    attachCompletion(started, completion)
    return started
  })()
}

/**
 * Cancel every active cloudflared sign-in, close its tracked isolated browser,
 * clear the locks, and resolve pending completions with code "canceled".
 */
export async function cancelCloudflareLogins(options = {}) {
  const entries = [...loginLocks.entries()]
  let loginsCanceled = 0
  let browsersClosed = 0
  const warnings = []
  for (const [host, lock] of entries) {
    if (typeof lock.cancel !== 'function') {
      if (loginLocks.get(host) === lock) loginLocks.delete(host)
      try {
        lock.child?.kill?.()
      } catch {
        // Best effort for a lock that never reached the cancellation hook.
      }
      loginsCanceled += 1
      continue
    }
    try {
      const result = await lock.cancel(options)
      loginsCanceled += result?.loginsCanceled ?? 0
      browsersClosed += result?.browsersClosed ?? 0
      for (const warning of result?.warnings ?? []) warnings.push(warning)
    } catch (error) {
      warnings.push(`Could not cancel the sign-in for ${host}: ${error instanceof Error ? error.message : String(error)}`)
      if (loginLocks.get(host) === lock) loginLocks.delete(host)
    }
  }
  return { loginsCanceled, browsersClosed, warnings }
}
