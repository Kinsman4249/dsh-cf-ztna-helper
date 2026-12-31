/**
 * Local-only Cloudflare Access sign-out.
 *
 * Removes Access app/org token files and their .lock/.url companions, cancels
 * plugin sign-ins, closes isolated sign-in browsers, and deletes the plugin
 * profile root. It never follows symlinks, never logs token values, and makes
 * no network calls.
 */
import fs from 'node:fs'
import path from 'node:path'
import {
  cancelCloudflareLogins,
  decodeJwtPayload,
  globRegex,
  setSignInBlockProvider,
} from './cloudflare-ztna.mjs'
import {
  closeAllSigninBrowsers,
  deleteSigninBrowserProfiles,
  resolveHomeDir,
} from './signin-browser.mjs'

const MAX_TOKEN_FILE_BYTES = 64 * 1024
let signOutPending = 0
let signOutIncomplete = false
let signOutNeedsExplicitSignIn = false
let signOutQueue = Promise.resolve()

function signOutBlock() {
  if (signOutPending > 0) {
    return {
      blocked: true,
      code: 'signout-in-progress',
      message: 'Local Cloudflare Access sign-out is running. Finish local sign-out in Model Extensions before starting another sign-in.',
    }
  }
  if (signOutIncomplete) {
    return {
      blocked: true,
      code: 'signout-incomplete',
      message: 'Local Cloudflare Access sign-out is incomplete. Finish local sign-out in Model Extensions (close the isolated sign-in window and retry) before using Cloudflare Access.',
    }
  }
  if (signOutNeedsExplicitSignIn) {
    return {
      blocked: true,
      code: 'signin-required-after-signout',
      message: 'Local Cloudflare Access sign-out completed. Start sign-in from Model Extensions before using Cloudflare Access again.',
    }
  }
  return { blocked: false }
}

setSignInBlockProvider(signOutBlock)

export function localSignOutBlock() {
  return signOutBlock()
}

/**
 * Explicit user sign-in clears only the post-sign-out requirement. It does not
 * bypass an in-progress or incomplete cleanup.
 */
export function allowSignInAfterSignOut() {
  if (signOutPending > 0 || signOutIncomplete) return false
  signOutNeedsExplicitSignIn = false
  return true
}

export function localSignOutStatus() {
  const block = signOutBlock()
  return {
    blocked: block.blocked,
    code: block.code,
    message: block.message,
    running: signOutPending > 0,
    incomplete: signOutIncomplete,
    signInRequired: signOutNeedsExplicitSignIn,
  }
}

function expandGlobHome(value, homeDir) {
  const text = String(value)
  if (text === '~') return homeDir
  if (text.startsWith('~/') || text.startsWith('~\\')) return path.join(homeDir, text.slice(2))
  return text
}

function tokenKindFromName(name) {
  if (name.endsWith('-org-token')) return 'org'
  if (name.endsWith('-token')) return 'app'
  return undefined
}

function companionName(name) {
  return name.endsWith('-token.lock') || name.endsWith('-token.url')
}

function isJwtLike(text) {
  if (typeof text !== 'string' || text.length === 0) return false
  const parts = text.split('.')
  if (parts.length !== 3) return false
  try {
    const payload = decodeJwtPayload(text)
    return payload !== null && typeof payload === 'object'
  } catch {
    return false
  }
}

function looksLikeAccessTokenFile(file, fsImpl) {
  let raw
  try {
    const stat = fsImpl.statSync(file)
    if (!stat.isFile() || stat.size > MAX_TOKEN_FILE_BYTES) return false
    raw = fsImpl.readFileSync(file, 'utf8').trim()
  } catch {
    return false
  }
  if (raw.length === 0) return false
  let candidate = raw
  try {
    const parsed = JSON.parse(raw)
    if (parsed !== null && typeof parsed === 'object') {
      if (typeof parsed.token !== 'string') return false
      candidate = parsed.token.trim()
    }
  } catch {
    // Raw JWT file.
  }
  return isJwtLike(candidate)
}

function safeLstat(fsImpl, file) {
  try {
    return fsImpl.lstatSync(file)
  } catch {
    return undefined
  }
}

function isRemovableEntry(stat) {
  return stat !== undefined && (stat.isFile() || stat.isSymbolicLink())
}

/**
 * Scan the default ~/.cloudflared directory and configured/learned token globs
 * outside it. The returned paths are internal; callers expose only counts.
 */
export function scanAccessMaterial({
  tokenGlobs = [],
  env = process.env,
  homeDir,
  fsImpl = fs,
} = {}) {
  const home = resolveHomeDir({ env, homeDir })
  const defaultDir = path.join(home, '.cloudflared')
  const tokens = new Map()
  const companions = new Map()

  let names = []
  try {
    names = fsImpl.readdirSync(defaultDir)
  } catch {
    names = []
  }
  for (const name of names) {
    const full = path.join(defaultDir, name)
    const stat = safeLstat(fsImpl, full)
    if (!isRemovableEntry(stat)) continue
    const kind = tokenKindFromName(name)
    if (kind !== undefined) {
      tokens.set(full, { path: full, kind, source: 'default' })
    } else if (companionName(name)) {
      companions.set(full, { path: full, source: 'default' })
    }
  }

  const seenGlobs = new Set()
  for (const rawGlob of tokenGlobs) {
    if (typeof rawGlob !== 'string' || rawGlob.trim().length === 0) continue
    const glob = rawGlob.trim()
    if (seenGlobs.has(glob)) continue
    seenGlobs.add(glob)
    const expanded = expandGlobHome(glob, home)
    const dir = path.resolve(path.dirname(expanded))
    const defaultResolved = path.resolve(defaultDir)
    if (dir === defaultResolved || dir.startsWith(defaultResolved + path.sep)) continue
    const regex = globRegex(path.basename(expanded))
    let candidates = []
    try {
      candidates = fsImpl.readdirSync(dir)
    } catch {
      continue
    }
    for (const name of candidates) {
      if (!regex.test(name)) continue
      const full = path.join(dir, name)
      const stat = safeLstat(fsImpl, full)
      // External globs are conservative: only regular token/JWT files, never
      // symlinks or unrelated files matched by a broad misconfigured glob.
      if (stat === undefined || !stat.isFile()) continue
      const kind = tokenKindFromName(name)
      const matched = kind !== undefined || looksLikeAccessTokenFile(full, fsImpl)
      if (!matched) continue
      tokens.set(full, { path: full, kind: kind ?? 'app', source: 'glob' })
      for (const suffix of ['.lock', '.url']) {
        const companionPath = full + suffix
        const companionStat = safeLstat(fsImpl, companionPath)
        if (isRemovableEntry(companionStat)) {
          companions.set(companionPath, { path: companionPath, source: 'glob-companion' })
        }
      }
    }
  }

  return {
    defaultDir,
    tokens: [...tokens.values()],
    companions: [...companions.values()],
  }
}

export function localAccessMaterialStatus(options = {}) {
  const material = scanAccessMaterial(options)
  let appTokens = 0
  let orgTokens = 0
  for (const token of material.tokens) {
    if (token.kind === 'org') orgTokens += 1
    else appTokens += 1
  }
  return {
    appTokens,
    orgTokens,
    companions: material.companions.length,
  }
}

function removeEntry(fsImpl, file) {
  try {
    fsImpl.unlinkSync(file)
    return true
  } catch (error) {
    if (error?.code === 'ENOENT') return false
    return false
  }
}

async function performLocalSignOut(options = {}) {
  const {
    tokenGlobs = [],
    env = process.env,
    homeDir,
    cacheDir,
    platform = process.platform,
    fsImpl = fs,
    logger,
    cancelLogins = cancelCloudflareLogins,
    closeBrowsers = closeAllSigninBrowsers,
    deleteProfiles = deleteSigninBrowserProfiles,
    closeTimeoutMs,
    cancelTimeoutMs,
    sleep,
    deleteRetries,
    deleteRetryDelayMs,
  } = options
  const home = resolveHomeDir({ env, homeDir })
  const browserOptions = {
    env,
    homeDir: home,
    cacheDir,
    fsImpl,
    ...(closeTimeoutMs === undefined ? {} : { closeTimeoutMs }),
    ...(cancelTimeoutMs === undefined ? {} : { cancelTimeoutMs }),
  }
  const warnings = []
  let loginsCanceled = 0
  let browsersClosed = 0

  // Stop sign-in writers and browser windows before deleting credentials.
  try {
    const canceled = await cancelLogins({
      platform,
      ...browserOptions,
      ...(options.spawnSync === undefined ? {} : { spawnSync: options.spawnSync }),
      ...(options.killProcess === undefined ? {} : { killProcess: options.killProcess }),
    })
    loginsCanceled += canceled?.loginsCanceled ?? 0
    browsersClosed += canceled?.browsersClosed ?? 0
    for (const warning of canceled?.warnings ?? []) warnings.push(warning)
  } catch (error) {
    warnings.push(`Could not cancel active Cloudflare Access sign-ins: ${error instanceof Error ? error.message : String(error)}`)
  }

  try {
    const closed = await closeBrowsers({
      platform,
      ...browserOptions,
      ...(options.spawnSync === undefined ? {} : { spawnSync: options.spawnSync }),
      ...(options.killProcess === undefined ? {} : { killProcess: options.killProcess }),
    })
    browsersClosed += closed?.browsersClosed ?? 0
    for (const warning of closed?.warnings ?? []) warnings.push(warning)
  } catch (error) {
    warnings.push(`Could not close isolated sign-in browsers: ${error instanceof Error ? error.message : String(error)}`)
  }

  const before = scanAccessMaterial({ tokenGlobs, env, homeDir: home, fsImpl })
  const tokensRemoved = { app: 0, org: 0 }
  let companionsRemoved = 0
  let failedRemovals = 0
  for (const token of before.tokens) {
    if (removeEntry(fsImpl, token.path)) {
      if (token.kind === 'org') tokensRemoved.org += 1
      else tokensRemoved.app += 1
    } else {
      failedRemovals += 1
    }
  }
  for (const companion of before.companions) {
    if (removeEntry(fsImpl, companion.path)) companionsRemoved += 1
    else failedRemovals += 1
  }

  const after = scanAccessMaterial({ tokenGlobs, env, homeDir: home, fsImpl })
  if (failedRemovals > 0 || after.tokens.length > 0 || after.companions.length > 0) {
    warnings.push('Some Cloudflare Access token files or companions could not be removed. Close programs using them and retry local sign-out.')
  }

  let profile
  try {
    profile = await deleteProfiles({
      env,
      homeDir: home,
      cacheDir,
      fsImpl,
      ...(sleep === undefined ? {} : { sleep }),
      ...(deleteRetries === undefined ? {} : { retries: deleteRetries }),
      ...(deleteRetryDelayMs === undefined ? {} : { retryDelayMs: deleteRetryDelayMs }),
    })
    for (const warning of profile?.warnings ?? []) warnings.push(warning)
  } catch (error) {
    warnings.push(`Could not delete the isolated sign-in browser profile: ${error instanceof Error ? error.message : String(error)}`)
    profile = { removed: false, present: true, warnings: [] }
  }

  const complete = warnings.length === 0
    && after.tokens.length === 0
    && after.companions.length === 0
    && profile?.present !== true
  signOutIncomplete = !complete
  signOutNeedsExplicitSignIn = complete

  const summary = {
    complete,
    tokensRemoved,
    companionsRemoved,
    loginsCanceled,
    browsersClosed,
    profileRemoved: profile?.removed === true,
    warnings,
  }
  if (complete) {
    logger?.info?.('dsh-cf-ztna-helper: local Cloudflare Access sign-out completed')
  } else {
    logger?.warn?.(`dsh-cf-ztna-helper: local Cloudflare Access sign-out incomplete: ${warnings.join(' ')}`)
  }
  return summary
}

/**
 * Serialize sign-out requests. A partial result keeps sign-in blocked until a
 * later retry succeeds. Unexpected failures also leave sign-in blocked.
 */
export async function localSignOut(options = {}) {
  signOutPending += 1
  const previous = signOutQueue
  let release
  signOutQueue = new Promise((resolve) => { release = resolve })
  try {
    await previous.catch(() => {})
    return await performLocalSignOut(options)
  } catch (error) {
    signOutIncomplete = true
    signOutNeedsExplicitSignIn = false
    throw error
  } finally {
    signOutPending -= 1
    release()
  }
}
