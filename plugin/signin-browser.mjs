/**
 * Isolated browser profile for plugin-initiated Cloudflare Access sign-in.
 *
 * The plugin never opens the user's default browser for sign-in. It launches a
 * dedicated browser profile under ~/.dsh/cache/dsh-cf-ztna-helper/signin-browser
 * so local sign-out can delete cookies/cache without touching unrelated sites.
 */
import { spawn as nodeSpawn, spawnSync as nodeSpawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const CACHE_PARTS = ['.dsh', 'cache', 'dsh-cf-ztna-helper']
const ACTIVE_BROWSERS = new Map()
const PROFILE_HASH_LENGTH = 16
const DEFAULT_CLOSE_TIMEOUT_MS = 1000

function envValue(env, name) {
  if (env === undefined || env === null) return undefined
  if (typeof env[name] === 'string') return env[name]
  const lower = name.toLowerCase()
  for (const [key, value] of Object.entries(env)) {
    if (key.toLowerCase() === lower && typeof value === 'string') return value
  }
  return undefined
}

export function resolveHomeDir({ env = process.env, homeDir } = {}) {
  if (typeof homeDir === 'string' && homeDir.trim().length > 0) return homeDir.trim()
  return envValue(env, 'USERPROFILE') || envValue(env, 'HOME') || os.homedir()
}

export function signinCacheRoot({ env = process.env, homeDir, cacheDir } = {}) {
  if (typeof cacheDir === 'string' && cacheDir.trim().length > 0) return cacheDir.trim()
  return path.join(resolveHomeDir({ env, homeDir }), ...CACHE_PARTS)
}

export function signinBrowserProfileRoot(options = {}) {
  return path.join(signinCacheRoot(options), 'signin-browser')
}

export function signinBrowserProfileDir({ browserId, hostname, env = process.env, homeDir, cacheDir } = {}) {
  const host = String(hostname ?? '').trim()
  const id = String(browserId ?? '').trim()
  if (host.length === 0 || id.length === 0) throw new Error('browser id and hostname are required')
  const digest = crypto.createHash('sha256').update(host).digest('hex').slice(0, PROFILE_HASH_LENGTH)
  return path.join(signinBrowserProfileRoot({ env, homeDir, cacheDir }), id, digest)
}

function pathDirectories(env, platform) {
  const raw = envValue(env, 'PATH')
  if (typeof raw !== 'string' || raw.length === 0) return []
  const delimiter = platform === 'win32' ? ';' : ':'
  return raw.split(delimiter).map(entry => entry.trim()).filter(Boolean)
}

function firstExisting(candidates, existsSync) {
  for (const candidate of candidates) {
    if (typeof candidate !== 'string' || candidate.length === 0) continue
    try {
      if (existsSync(candidate)) return candidate
    } catch {
      // Ignore an unreadable candidate and keep looking.
    }
  }
  return undefined
}

function pathCandidates(names, { env, platform, existsSync }) {
  const found = []
  const join = platform === 'win32' ? path.win32.join : path.join
  for (const dir of pathDirectories(env, platform)) {
    for (const name of names) found.push(join(dir, name))
  }
  return firstExisting(found, existsSync)
}

function windowsInstallPaths(env, bases, segments) {
  const paths = []
  for (const base of bases) {
    const root = envValue(env, base)
    if (typeof root !== 'string' || root.length === 0) continue
    paths.push(path.win32.join(root, ...segments))
  }
  return paths
}

const WINDOWS_BROWSERS = [
  {
    id: 'edge',
    name: 'Microsoft Edge',
    kind: 'chromium',
    commandNames: ['msedge.exe'],
    installPaths: (env) => windowsInstallPaths(
      env,
      ['ProgramFiles(x86)', 'ProgramFiles', 'LOCALAPPDATA'],
      ['Microsoft', 'Edge', 'Application', 'msedge.exe'],
    ),
  },
  {
    id: 'chrome',
    name: 'Google Chrome',
    kind: 'chromium',
    commandNames: ['chrome.exe'],
    installPaths: (env) => windowsInstallPaths(
      env,
      ['ProgramFiles', 'ProgramFiles(x86)', 'LOCALAPPDATA'],
      ['Google', 'Chrome', 'Application', 'chrome.exe'],
    ),
  },
  {
    id: 'firefox',
    name: 'Mozilla Firefox',
    kind: 'firefox',
    commandNames: ['firefox.exe'],
    installPaths: (env) => windowsInstallPaths(
      env,
      ['ProgramFiles', 'ProgramFiles(x86)', 'LOCALAPPDATA'],
      ['Mozilla Firefox', 'firefox.exe'],
    ),
  },
]

const MACOS_BROWSERS = [
  {
    id: 'chrome',
    name: 'Google Chrome',
    kind: 'chromium',
    commandNames: ['google-chrome', 'google-chrome-stable'],
    installPaths: () => ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'],
  },
  {
    id: 'edge',
    name: 'Microsoft Edge',
    kind: 'chromium',
    commandNames: ['microsoft-edge'],
    installPaths: () => ['/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'],
  },
  {
    id: 'brave',
    name: 'Brave',
    kind: 'chromium',
    commandNames: ['brave-browser', 'brave'],
    installPaths: () => ['/Applications/Brave Browser.app/Contents/MacOS/Brave Browser'],
  },
  {
    id: 'firefox',
    name: 'Mozilla Firefox',
    kind: 'firefox',
    commandNames: ['firefox'],
    installPaths: () => ['/Applications/Firefox.app/Contents/MacOS/firefox'],
  },
]

const LINUX_BROWSERS = [
  {
    id: 'chrome',
    name: 'Google Chrome',
    kind: 'chromium',
    commandNames: ['google-chrome', 'google-chrome-stable'],
    installPaths: () => [],
  },
  {
    id: 'chromium',
    name: 'Chromium',
    kind: 'chromium',
    commandNames: ['chromium', 'chromium-browser'],
    installPaths: () => [],
  },
  {
    id: 'edge',
    name: 'Microsoft Edge',
    kind: 'chromium',
    commandNames: ['microsoft-edge', 'microsoft-edge-stable'],
    installPaths: () => [],
  },
  {
    id: 'brave',
    name: 'Brave',
    kind: 'chromium',
    commandNames: ['brave-browser', 'brave'],
    installPaths: () => [],
  },
  {
    id: 'firefox',
    name: 'Mozilla Firefox',
    kind: 'firefox',
    commandNames: ['firefox'],
    installPaths: () => [],
  },
]

/**
 * Detect a browser that supports a private profile. Returns undefined when no
 * supported browser is installed; callers must not fall back to the default
 * browser.
 */
export function detectSigninBrowser({
  platform = process.platform,
  env = process.env,
  existsSync = fs.existsSync,
  homeDir,
} = {}) {
  const table = platform === 'win32'
    ? WINDOWS_BROWSERS
    : platform === 'darwin'
      ? MACOS_BROWSERS
      : LINUX_BROWSERS
  const context = { env, platform, existsSync, homeDir }
  for (const candidate of table) {
    const found = pathCandidates(candidate.commandNames, context)
      ?? firstExisting(candidate.installPaths(env), existsSync)
    if (found !== undefined) {
      return { id: candidate.id, name: candidate.name, path: found, kind: candidate.kind }
    }
  }
  return undefined
}

/**
 * Build a cloudflared child environment whose PATH contains no browser
 * launcher. cloudflared then prints the login URL instead of opening the
 * normal browser; the plugin opens that URL in the isolated profile.
 */
export function suppressedBrowserEnvironment({
  env = process.env,
  cacheDir,
  homeDir,
  fsImpl = fs,
} = {}) {
  const loginPath = path.join(signinCacheRoot({ env, homeDir, cacheDir }), 'login-path')
  fsImpl.mkdirSync(loginPath, { recursive: true, mode: 0o700 })
  const child = {}
  for (const [key, value] of Object.entries(env)) {
    if (/^path$/i.test(key)) continue
    child[key] = value
  }
  child.PATH = loginPath
  return { env: child, cwd: loginPath, loginPath }
}

function browserArguments(browser, profileDir, url) {
  if (browser.kind === 'firefox') return ['-profile', profileDir, '-no-remote', url]
  return [
    `--user-data-dir=${profileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--new-window',
    url,
  ]
}

function childExited(child) {
  if (child === undefined || child === null) return true
  if (typeof child.exitCode === 'number') return true
  if (child.signalCode !== undefined && child.signalCode !== null) return true
  return false
}

function activeEntryCount() {
  let count = 0
  for (const entry of ACTIVE_BROWSERS.values()) {
    if (!entry.exited && !childExited(entry.child)) count += 1
  }
  return count
}

export function activeSigninBrowserCount() {
  return activeEntryCount()
}

/**
 * Launch the isolated browser window for one hostname. The absolute executable
 * is spawned directly, without a shell, so spaces stay inside single arguments.
 */
export function launchSigninBrowser({
  hostname,
  url,
  browser,
  platform = process.platform,
  env = process.env,
  homeDir,
  cacheDir,
  spawn = nodeSpawn,
  fsImpl = fs,
  logger,
} = {}) {
  const host = String(hostname ?? '').trim()
  const targetUrl = String(url ?? '').trim()
  if (host.length === 0 || targetUrl.length === 0) {
    return { ok: false, code: 'browser-launch-error', message: 'hostname and sign-in URL are required' }
  }
  if (browser === undefined || browser === null || typeof browser.path !== 'string' || browser.path.length === 0) {
    return { ok: false, code: 'browser-launch-error', message: 'no isolated browser was resolved' }
  }
  const profileDir = signinBrowserProfileDir({
    browserId: browser.id,
    hostname: host,
    env,
    homeDir,
    cacheDir,
  })
  try {
    fsImpl.mkdirSync(profileDir, { recursive: true, mode: 0o700 })
  } catch (error) {
    return {
      ok: false,
      code: 'browser-launch-error',
      message: `could not create the isolated browser profile: ${error instanceof Error ? error.message : String(error)}`,
    }
  }

  const args = browserArguments(browser, profileDir, targetUrl)
  let child
  try {
    child = spawn(browser.path, args, {
      detached: true,
      stdio: 'ignore',
      env,
      windowsHide: false,
    })
  } catch (error) {
    return {
      ok: false,
      code: 'browser-launch-error',
      message: error instanceof Error ? error.message : String(error),
    }
  }
  if (child === undefined || child === null) {
    return { ok: false, code: 'browser-launch-error', message: 'browser spawn returned no process' }
  }

  const entry = {
    hostname: host,
    child,
    browser: { id: browser.id, name: browser.name, kind: browser.kind, path: browser.path },
    profileDir,
    platform,
    exited: false,
    startedAt: Date.now(),
  }
  ACTIVE_BROWSERS.set(host, entry)
  child.once?.('exit', () => {
    entry.exited = true
    if (ACTIVE_BROWSERS.get(host) === entry) ACTIVE_BROWSERS.delete(host)
  })
  child.once?.('error', (error) => {
    logger?.warn?.(`dsh-cf-ztna-helper: isolated sign-in browser error for ${host}: ${error instanceof Error ? error.message : String(error)}`)
  })
  try {
    child.unref?.()
  } catch {
    // unref is optional for injected fake processes.
  }
  logger?.info?.(`dsh-cf-ztna-helper: isolated sign-in browser ${browser.name} opened for ${host}`)
  return {
    ok: true,
    code: 'browser-launched',
    browser: { id: browser.id, name: browser.name, kind: browser.kind, path: browser.path },
    profileDir,
  }
}

function waitForEntryExit(entry, timeoutMs) {
  if (entry.exited || childExited(entry.child)) return Promise.resolve(true)
  if (typeof entry.child?.once !== 'function') return Promise.resolve(false)
  return new Promise((resolve) => {
    let done = false
    const finish = (value) => {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve(value)
    }
    const timer = setTimeout(() => finish(entry.exited || childExited(entry.child)), timeoutMs)
    timer.unref?.()
    entry.child.once('exit', () => finish(true))
    entry.child.once('error', () => finish(false))
  })
}

async function terminateEntry(entry, {
  env = process.env,
  spawnSync = nodeSpawnSync,
  killProcess = (pid, signal) => process.kill(pid, signal),
  closeTimeoutMs = DEFAULT_CLOSE_TIMEOUT_MS,
} = {}) {
  if (entry.exited || childExited(entry.child)) return { closed: false, warnings: [] }
  const pid = entry.child?.pid
  if (typeof pid !== 'number' || !Number.isFinite(pid) || pid <= 0) {
    return { closed: false, warnings: ['The isolated sign-in browser did not expose a process id; close its window and retry.'] }
  }
  const platform = entry.platform ?? process.platform
  const warnings = []
  if (platform === 'win32') {
    const systemRoot = envValue(env, 'SystemRoot') || envValue(env, 'windir') || 'C:\\Windows'
    const taskkill = path.win32.join(systemRoot, 'System32', 'taskkill.exe')
    let result
    try {
      result = spawnSync(taskkill, ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 5000 })
    } catch (error) {
      warnings.push(`Could not run taskkill for the isolated sign-in browser: ${error instanceof Error ? error.message : String(error)}`)
    }
    const exited = await waitForEntryExit(entry, closeTimeoutMs)
    if (!exited) warnings.push('The isolated sign-in browser did not close within the timeout; close its window and retry.')
    return { closed: exited, warnings }
  }

  let exited = false
  try {
    killProcess(-pid, 'SIGTERM')
  } catch (error) {
    const code = error?.code
    if (code === 'ESRCH') {
      entry.exited = true
      return { closed: false, warnings: [] }
    }
    warnings.push(`Could not terminate the isolated sign-in browser: ${error instanceof Error ? error.message : String(error)}`)
  }
  exited = await waitForEntryExit(entry, closeTimeoutMs)
  if (!exited) {
    try {
      killProcess(-pid, 'SIGKILL')
    } catch (error) {
      if (error?.code !== 'ESRCH') {
        warnings.push(`Could not force-stop the isolated sign-in browser: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    exited = await waitForEntryExit(entry, closeTimeoutMs)
  }
  if (!exited) warnings.push('The isolated sign-in browser did not close within the timeout; close its window and retry.')
  return { closed: exited, warnings }
}

/**
 * Close the isolated browser tracked for one hostname, using its live child
 * handle. It never kills a bare PID read from disk.
 */
export async function closeSigninBrowserForHostname(hostname, options = {}) {
  const host = String(hostname ?? '').trim()
  const entry = ACTIVE_BROWSERS.get(host)
  if (entry === undefined) return { closed: false, warnings: [] }
  ACTIVE_BROWSERS.delete(host)
  const result = await terminateEntry(entry, options)
  return { ...result, browser: entry.browser }
}

export async function closeAllSigninBrowsers(options = {}) {
  const entries = [...ACTIVE_BROWSERS.entries()]
  ACTIVE_BROWSERS.clear()
  let browsersClosed = 0
  const warnings = []
  for (const [, entry] of entries) {
    const result = await terminateEntry(entry, options)
    if (result.closed) browsersClosed += 1
    warnings.push(...result.warnings)
  }
  return { browsersClosed, warnings }
}

/**
 * Remove the whole plugin-owned signin-browser profile root. Rejects a symlink
 * root without following it, retries transient Windows locks, then verifies
 * absence.
 */
export async function deleteSigninBrowserProfiles({
  env = process.env,
  homeDir,
  cacheDir,
  fsImpl = fs,
  sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms)),
  retries = 3,
  retryDelayMs = 100,
} = {}) {
  const root = signinBrowserProfileRoot({ env, homeDir, cacheDir })
  let stat
  try {
    stat = fsImpl.lstatSync(root)
  } catch (error) {
    if (error?.code === 'ENOENT') return { removed: false, present: false, warnings: [] }
    return {
      removed: false,
      present: true,
      warnings: [`Could not inspect the isolated sign-in browser profile: ${error instanceof Error ? error.message : String(error)}`],
    }
  }
  if (stat.isSymbolicLink()) {
    return {
      removed: false,
      present: true,
      warnings: ['The isolated sign-in browser profile path is a symlink; refusing to follow or delete it.'],
    }
  }
  if (!stat.isDirectory()) {
    return {
      removed: false,
      present: true,
      warnings: ['The isolated sign-in browser profile path is not a directory; refusing to delete it.'],
    }
  }

  let lastError
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      fsImpl.rmSync(root, {
        recursive: true,
        force: true,
        maxRetries: 2,
        retryDelay: retryDelayMs,
      })
      lastError = undefined
      break
    } catch (error) {
      lastError = error
      const retryable = ['EBUSY', 'EPERM', 'ENOTEMPTY', 'EACCES'].includes(error?.code)
      if (!retryable || attempt === retries) break
      await sleep(retryDelayMs)
    }
  }

  let present = false
  try {
    fsImpl.lstatSync(root)
    present = true
  } catch (error) {
    if (error?.code !== 'ENOENT') present = true
  }
  if (!present) return { removed: true, present: false, warnings: [] }
  const detail = lastError !== undefined && lastError?.code !== undefined ? ` (${lastError.code})` : ''
  return {
    removed: false,
    present: true,
    warnings: [
      `Could not delete the isolated sign-in browser profile${detail}. Close any isolated sign-in window, then retry local sign-out.`,
    ],
  }
}

/**
 * Read-only status for Model Extensions and the bridge describe response.
 * It reports only counts and browser identity, never profile contents.
 */
export function signinBrowserSnapshot({
  env = process.env,
  homeDir,
  cacheDir,
  platform = process.platform,
  existsSync = fs.existsSync,
  fsImpl = fs,
} = {}) {
  const root = signinBrowserProfileRoot({ env, homeDir, cacheDir })
  let profilePresent = false
  try {
    const stat = fsImpl.lstatSync(root)
    profilePresent = stat.isDirectory() || stat.isSymbolicLink()
  } catch {
    profilePresent = false
  }
  const browser = detectSigninBrowser({ platform, env, existsSync, homeDir })
  return {
    profilePresent,
    activeBrowserWindows: activeSigninBrowserCount(),
    signInBrowser: browser === undefined ? null : { id: browser.id, name: browser.name },
  }
}
