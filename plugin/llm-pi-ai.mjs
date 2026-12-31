/**
 * dsh-cf-ztna-helper — 保留官方适配器的 User-Agent 注入器。
 *
 * 旧版插件会禁用并替换官方 `llm-pi-ai` 适配器，因此必须自己解析 SSE 流，
 * 也因此承担了参数截断 400、reasoning_content 回传等契约风险。
 *
 * 本版本改为 B 方案：官方 `llm-pi-ai` 适配器完全保留（流解析、reasoning
 * 回传、工具调用、上下文窗口判定等全部由官方 pi-ai 处理），本插件只做一件
 * 事——把官方适配器因 attribution 保留名过滤而丢掉的 `user-agent` 在请求
 * 最后一层补回去。
 *
 * 实现：官方适配器把 `user-agent` 当作保留头（`requestHeaders()` 过滤），
 * 但底层 pi-ai 库的 `applyAuth` 支持 `options.transformHeaders` 钩子，它在
 * 所有头合并完成之后执行。本插件等 `llm/adapters-updated` 事件拿到官方
 * `PiAiAdapter` 实例，wrap 其 `current()` 产生的每个 snapshot，给
 * `snapshot.models.streamSimple` 的 options 注入该钩子；UA 值来自官方
 * `llm-pi-ai.providers.<route>.headers['User-Agent']`（大小写不敏感），
 * 因此配置入口仍是官方 Models/设置页面，无需任何新配置项。
 */

// dsh ≥0.1.5 移除了 settingsNamespace 品牌函数：命名空间现在就是纯字符串
// （小写连字符标识符）。旧版 settingsNamespace('llm-pi-ai') 只是加品牌，
// 两边 API（get/describe/mutate）对纯字符串的接受方式完全一致。
import { SettingsConflictError } from '@deepseek-ai/dsh-settings'
import { PiAiAdapter } from '@deepseek-ai/dsh-llm-pi-ai'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import {
  activeCloudflareLoginCount,
  cachedCloudflaredPath,
  cloudflareLoginRunning,
  cloudflaredServiceStatus,
  cookieForHostname,
  decodeJwtPayload,
  detectCloudflareAccessChallenge,
  ensureCloudflareLogin,
  findCloudflared,
  hostnameFromChallengeUrl,
  hostnameFromLoginUrl,
  hostnameFromWwwAuth,
  manualLoginCommand,
  newestAccessTokenFile,
  readAccessTokenFromFile,
  ztnaFromBaseURL,
} from './cloudflare-ztna.mjs'
import {
  allowSignInAfterSignOut,
  localAccessMaterialStatus,
  localSignOut,
  localSignOutBlock,
  localSignOutStatus,
} from './local-signout.mjs'
import { signinBrowserSnapshot } from './signin-browser.mjs'

export const name = 'dsh-cf-ztna-helper'
export const inject = ['llm', 'settings']

const NS = 'llm-pi-ai'

// Kinsman4249 fork: Cloudflare Access cookie injection for tunnel-backed
// providers. The tunnel provider is discovered from the current settings
// instead of a hardcoded route: explicit cloudflareAccess.provider wins,
// otherwise the first configured provider with an Access token, a learned
// challenge, or a matching loginUrl is selected.
const ACCESS_DEFAULTS = Object.freeze({
  enabled: true,
  cookieName: 'CF_Authorization',
  acceptEncoding: 'identity',
})

function providerApi(profile) {
  return typeof profile?.api === 'string' && profile.api.trim().length > 0 ? profile.api.trim() : 'openai-completions'
}

function tunnelTargetFor(config, section, overrides) {
  const providers = section?.providers !== null && typeof section?.providers === 'object' ? section.providers : {}
  const targetFrom = (provider, baseURL, learned) => {
    const derived = ztnaFromBaseURL(baseURL)
    const hostname = learned?.hostname
      ?? derived?.hostname
      ?? (overrides.loginUrl !== undefined ? hostnameFromLoginUrl(overrides.loginUrl) : undefined)
    if (hostname === undefined) return undefined
    const fromHost = ztnaFromBaseURL(`https://${hostname}`) ?? {
      hostname,
      loginUrl: `https://${hostname}`,
      tokenGlob: `~/.cloudflared/${hostname}-*-token`,
    }
    return {
      provider,
      baseURL,
      hostname,
      loginUrl: overrides.loginUrl ?? learned?.loginUrl ?? fromHost.loginUrl,
      tokenGlob: overrides.tokenGlob ?? learned?.tokenGlob ?? fromHost.tokenGlob,
      tunnelEndpoint: baseURL !== undefined ? discoveryListingUrl(baseURL, providerApi(providers[provider])) : undefined,
    }
  }
  if (overrides.provider !== undefined) {
    const provider = overrides.provider
    const profile = providers[provider]
    const baseURL = typeof profile?.baseURL === 'string' && profile.baseURL.trim().length > 0 ? profile.baseURL.trim() : undefined
    return targetFrom(provider, baseURL, LEARNED_ZTNA.get(provider))
  }
  for (const [provider, profile] of Object.entries(providers)) {
    const baseURL = typeof profile?.baseURL === 'string' && profile.baseURL.trim().length > 0 ? profile.baseURL.trim() : undefined
    const derived = ztnaFromBaseURL(baseURL)
    if (derived === undefined) continue
    const learned = LEARNED_ZTNA.get(provider)
    const learnedByHostname = LEARNED_ZTNA_HOSTNAMES.has(derived.hostname)
    const hasToken = newestAccessTokenFile(derived.tokenGlob) !== undefined
    const matchesLoginUrl = overrides.loginUrl !== undefined && hostnameFromLoginUrl(overrides.loginUrl) === derived.hostname
    if (learned !== undefined || learnedByHostname || hasToken || matchesLoginUrl) {
      return targetFrom(provider, baseURL, learned)
    }
  }
  if (overrides.loginUrl !== undefined) {
    const hostname = hostnameFromLoginUrl(overrides.loginUrl)
    if (hostname !== undefined) {
      const fromHost = ztnaFromBaseURL(`https://${hostname}`) ?? {
        hostname,
        loginUrl: `https://${hostname}`,
        tokenGlob: `~/.cloudflared/${hostname}-*-token`,
      }
      return {
        provider: undefined,
        baseURL: undefined,
        hostname,
        loginUrl: overrides.loginUrl,
        tokenGlob: overrides.tokenGlob ?? fromHost.tokenGlob,
        tunnelEndpoint: undefined,
      }
    }
  }
  return undefined
}

function cloudflareAccessOf(config, section, selectedProvider) {
  const overrides = accessOverrides(config)
  if (!overrides.enabled) return { enabled: false }
  const selected = typeof selectedProvider === 'string' && selectedProvider.trim().length > 0
    ? selectedProvider.trim()
    : undefined
  const targetOverrides = selected !== undefined ? { ...overrides, provider: selected } : overrides
  const target = tunnelTargetFor(config, section, targetOverrides)
  return {
    enabled: true,
    provider: target?.provider ?? targetOverrides.provider,
    baseURL: target?.baseURL,
    hostname: target?.hostname,
    tokenGlob: target?.tokenGlob,
    loginUrl: target?.loginUrl,
    cookieName: overrides.cookieName ?? ACCESS_DEFAULTS.cookieName,
    acceptEncoding: overrides.acceptEncoding ?? ACCESS_DEFAULTS.acceptEncoding,
    originUrl: overrides.originUrl,
    cloudflaredPath: overrides.cloudflaredPath,
    tunnelEndpoint: target?.tunnelEndpoint,
  }
}

// Explicit cloudflareAccess overrides. Omitted fields are derived from the
// dynamically selected tunnel provider.
function accessOverrides(config) {
  const raw = config?.cloudflareAccess
  if (raw === false || raw?.enabled === false) return { enabled: false }
  const settings = raw !== null && typeof raw === 'object' ? raw : {}
  const text = (value) => typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined
  return {
    enabled: true,
    provider: text(settings.provider),
    tokenGlob: text(settings.tokenGlob),
    cookieName: text(settings.cookieName),
    loginUrl: text(settings.loginUrl),
    acceptEncoding: text(settings.acceptEncoding),
    originUrl: text(settings.originUrl),
    cloudflaredPath: text(settings.cloudflaredPath),
  }
}

export function cloudflareAccessCookie(config, section) {
  const access = cloudflareAccessOf(config, section)
  if (!access.enabled) return undefined
  const blocked = localSignOutBlockedError()
  if (blocked !== undefined) throw blocked
  if (typeof access.tokenGlob !== 'string' || access.tokenGlob.length === 0) {
    throw new Error('No Cloudflare Access tunnel provider detected; configure a provider baseURL behind Cloudflare Access or set cloudflareAccess.provider')
  }
  const file = newestAccessTokenFile(access.tokenGlob)
  if (file === undefined) {
    throw new Error(`Cloudflare Access token file not found for pattern "${access.tokenGlob}"; sign in from Model Extensions.`)
  }
  const token = readAccessTokenFromFile(file)
  let payload
  try {
    payload = decodeJwtPayload(token)
  } catch {
    throw new Error(`Cloudflare Access token file "${path.basename(file)}" is not a valid JWT; sign in from Model Extensions.`)
  }
  const exp = typeof payload.exp === 'number' ? payload.exp : undefined
  if (exp === undefined) {
    throw new Error('Cloudflare Access token has no expiry; sign in from Model Extensions.')
  }
  if (exp <= Math.floor(Date.now() / 1000) + 30) {
    throw new Error('Cloudflare Access token expired; sign in from Model Extensions.')
  }
  return `${access.cookieName}=${token}`
}

function accessTokenStatus(access) {
  if (typeof access.tokenGlob !== 'string' || access.tokenGlob.length === 0) {
    return { status: 'missing', detail: 'No Cloudflare Access tunnel provider or token glob detected' }
  }
  const file = newestAccessTokenFile(access.tokenGlob)
  if (file === undefined) {
    return { status: 'missing', detail: `No token file matches ${access.tokenGlob}` }
  }
  let token
  try {
    token = readAccessTokenFromFile(file)
  } catch (error) {
    return { status: 'invalid', detail: `Could not read ${path.basename(file)}: ${error.message}` }
  }
  let payload
  try {
    payload = decodeJwtPayload(token)
  } catch {
    return { status: 'invalid', detail: `${path.basename(file)} is not a valid JWT` }
  }
  const exp = typeof payload.exp === 'number' ? payload.exp : undefined
  if (exp === undefined) return { status: 'invalid', detail: `${path.basename(file)} has no expiry` }
  const remaining = exp - Math.floor(Date.now() / 1000)
  if (remaining <= 30) {
    return { status: 'expired', detail: `${path.basename(file)} expired about ${Math.max(1, Math.round(Math.abs(remaining) / 3600))}h ago` }
  }
  return { status: 'ok', detail: `${path.basename(file)} valid for about ${Math.round(remaining / 3600)}h` }
}

async function tunnelMetricsStatus() {
  for (const port of [20241, 20242, 20243, 20244, 20245]) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/metrics`, { signal: AbortSignal.timeout(2000) })
      if (!response.ok) continue
      const text = await response.text()
      const match = /^cloudflared_tunnel_ha_connections\s+(\d+)\s*$/m.exec(text)
      if (match) return { haConnections: Number(match[1]), port }
    } catch {
      // Try the next metrics port.
    }
  }
  return { haConnections: undefined, port: undefined }
}

async function tunnelEndpointStatus(access) {
  if (typeof access.tunnelEndpoint !== 'string' || access.tunnelEndpoint.length === 0) {
    return { ok: false, status: 'skipped', detail: 'No configured provider baseURL to probe' }
  }
  let cookie
  if (typeof access.hostname === 'string' && typeof access.tokenGlob === 'string') {
    try {
      cookie = cookieForHostname(access.hostname, access.cookieName, access.tokenGlob)
    } catch {
      cookie = undefined
    }
  }
  const headers = {
    accept: 'application/json',
    'accept-encoding': access.acceptEncoding ?? 'identity',
  }
  if (cookie !== undefined) headers.cookie = cookie
  try {
    const response = await fetch(access.tunnelEndpoint, {
      method: 'GET',
      headers,
      redirect: 'manual',
      signal: AbortSignal.timeout(5000),
    })
    const challenge = detectCloudflareAccessChallenge(response)
    discardDiscoveryBody(response)
    if (challenge !== undefined) {
      return {
        ok: false,
        status: 'attention',
        detail: `Cloudflare Access challenge (${challenge.kind}) at ${access.tunnelEndpoint}`,
      }
    }
    const ok = response.status === 200 || response.status === 401
    return { ok, status: ok ? 'ok' : 'attention', detail: `HTTP ${response.status} from ${access.tunnelEndpoint}` }
  } catch (error) {
    return { ok: false, status: 'attention', detail: `${access.tunnelEndpoint} unreachable: ${error.message}` }
  }
}

async function originStatus(access) {
  if (typeof access.originUrl !== 'string' || access.originUrl.length === 0) {
    return { ok: true, status: 'skipped', detail: 'No explicit local origin probe configured' }
  }
  try {
    const response = await fetch(access.originUrl, { signal: AbortSignal.timeout(5000) })
    const ok = response.status === 200 || response.status === 401
    return { ok, detail: `HTTP ${response.status} from ${access.originUrl}` }
  } catch (error) {
    return { ok: false, detail: `${access.originUrl} unreachable: ${error.message}` }
  }
}

export async function cloudflareTunnelCheck(config, section, selectedProvider) {
  const access = cloudflareAccessOf(config, section, selectedProvider)
  if (!access.enabled) {
    return {
      summary: 'needs attention',
      checks: [{ name: 'Access injection', status: 'attention', detail: 'cloudflareAccess.enabled is false' }],
      guidance: ['Enable cloudflareAccess in the plugin row config.'],
      settings: access,
    }
  }

  const providerDetected = typeof access.provider === 'string' && typeof access.tokenGlob === 'string'
  const installed = findCloudflared({ cloudflaredPath: access.cloudflaredPath })
  const cached = cachedCloudflaredPath()
  const binary = installed ?? cached
  const binarySource = installed !== undefined ? 'installed' : cached !== undefined ? 'downloaded' : undefined
  const service = cloudflaredServiceStatus()
  const metrics = await tunnelMetricsStatus()
  const token = accessTokenStatus(access)
  const endpoint = await tunnelEndpointStatus(access)
  const localChecks = typeof access.originUrl === 'string' && access.originUrl.length > 0
  const origin = await originStatus(access)
  const checks = []

  checks.push({
    name: 'tunnel provider',
    status: providerDetected ? 'ok' : 'missing',
    detail: providerDetected
      ? `${access.provider} at ${access.baseURL ?? access.loginUrl ?? 'unknown endpoint'}`
      : 'No configured provider behind Cloudflare Access detected; configure a provider baseURL or set cloudflareAccess.provider',
  })
  if (binary) {
    let version = ''
    try {
      const result = spawnSync(binary, ['--version'], { encoding: 'utf8', timeout: 3000 })
      if (result.status === 0) version = (result.stdout || '').trim().split('\n')[0]
    } catch {
      // Version is optional detail.
    }
    checks.push({
      name: 'cloudflared binary',
      status: 'ok',
      detail: `${binary}${version ? ` (${version})` : ''}${binarySource === 'downloaded' ? ' (verified cache; not on PATH)' : ''}`,
    })
  } else {
    checks.push({ name: 'cloudflared binary', status: 'missing', detail: 'cloudflared not found in the platform search paths, PATH, or verified cache' })
  }
  checks.push({
    name: 'cloudflared launch agent',
    status: service.running ? 'ok' : process.platform === 'darwin' ? 'attention' : 'skipped',
    detail: service.detail,
  })
  checks.push({
    name: 'tunnel connections',
    status: metrics.haConnections === undefined ? (localChecks ? 'attention' : 'unknown') : metrics.haConnections >= 1 ? 'ok' : 'attention',
    detail: metrics.haConnections === undefined
      ? (localChecks ? 'metrics unavailable on 127.0.0.1:20241-20245' : 'metrics unavailable; not required for remote tunnel endpoint')
      : `${metrics.haConnections} HA connection(s) on metrics port ${metrics.port}`,
  })
  checks.push({ name: 'Access token', status: token.status === 'ok' ? 'ok' : 'attention', detail: token.detail })
  checks.push({
    name: 'tunnel endpoint',
    status: endpoint.status === 'ok' ? 'ok' : endpoint.status === 'skipped' ? 'skipped' : 'attention',
    detail: endpoint.detail,
  })
  if (localChecks) {
    checks.push({ name: 'local origin', status: origin.ok ? 'ok' : 'attention', detail: origin.detail })
  }

  const guidance = []
  if (!providerDetected) {
    guidance.push('Add a provider whose baseURL is behind Cloudflare Access, or set cloudflareAccess.provider. The first provider with a matching Access token or observed challenge is used automatically.')
  }
  if (!binary) {
    guidance.push('cloudflared is not installed and no verified cached download was found. The plugin downloads cloudflared automatically on sign-in; install the official Cloudflare Tunnel client from https://github.com/cloudflare/cloudflared/releases or set cloudflareAccess.cloudflaredPath if needed.')
  }
  if (localChecks && process.platform === 'darwin' && !service.running && binary) {
    guidance.push('Load or start the Cloudflare Tunnel launch agent com.cloudflare.cloudflared. If it is loaded, restart it with launchctl kickstart -k gui/<uid>/com.cloudflare.cloudflared.')
  }
  if (localChecks && metrics.haConnections === undefined) {
    guidance.push('Tunnel metrics are unavailable; make sure cloudflared is running and its metrics server is on 127.0.0.1:20241-20245.')
  } else if (localChecks && metrics.haConnections < 1) {
    guidance.push('Tunnel has zero HA connections; restart com.cloudflare.cloudflared and check the network route.')
  }
  if (token.status !== 'ok' && providerDetected) {
    const loginUrl = access.loginUrl ?? (typeof access.hostname === 'string' ? `https://${access.hostname}` : 'https://HOSTNAME')
    guidance.push(`Run ${manualLoginCommand(binary, loginUrl)} to create or refresh the Access token file.`)
  }
  if (endpoint.status !== 'ok' && endpoint.status !== 'skipped') {
    guidance.push('Tunnel endpoint check failed; confirm the provider baseURL, Cloudflare tunnel, and Access token. An HTTP 401 from the origin is normal without an API key and counts as reachable.')
  }
  if (localChecks && !origin.ok) {
    guidance.push(`Local origin is unhealthy; check the service listening at ${access.originUrl}.`)
  }

  const localOk = !localChecks
    || (origin.ok && (process.platform !== 'darwin' || service.running) && metrics.haConnections !== undefined && metrics.haConnections >= 1)
  const ready = providerDetected && binary !== undefined && token.status === 'ok' && endpoint.status === 'ok' && localOk
  return { summary: ready ? 'ready' : 'needs attention', checks, guidance, settings: access }
}

/**
 * First-endpoint onboarding check. Given a user-supplied baseURL, derive the
 * Cloudflare Access target, report the Access token state, and probe the
 * tunnel endpoint when a valid token is available. No token value is returned.
 */
export async function cloudflareOnboardingStatus(baseURL, config = {}) {
  const raw = typeof baseURL === 'string' ? baseURL.trim() : ''
  if (raw.length === 0) {
    return {
      ok: false,
      code: 'invalid-base-url',
      message: 'Enter the Cloudflare Access protected base URL, for example https://HOSTNAME/v1/',
    }
  }
  const target = ztnaFromBaseURL(raw)
  if (target === undefined) {
    return {
      ok: false,
      code: 'invalid-base-url',
      message: `Could not derive a Cloudflare Access hostname from baseURL "${raw}"`,
    }
  }
  const overrides = accessOverrides(config)
  const access = {
    enabled: true,
    hostname: target.hostname,
    loginUrl: overrides.loginUrl ?? target.loginUrl,
    tokenGlob: overrides.tokenGlob ?? target.tokenGlob,
    cookieName: overrides.cookieName ?? ACCESS_DEFAULTS.cookieName,
    acceptEncoding: overrides.acceptEncoding ?? ACCESS_DEFAULTS.acceptEncoding,
    tunnelEndpoint: discoveryListingUrl(raw, 'openai-completions'),
  }
  const token = accessTokenStatus(access)
  const endpoint = token.status === 'ok'
    ? await tunnelEndpointStatus(access)
    : { ok: false, status: 'skipped', detail: 'Sign in first to probe the tunnel endpoint' }
  return {
    ok: true,
    value: {
      baseURL: raw,
      hostname: access.hostname,
      loginUrl: access.loginUrl,
      tokenGlob: access.tokenGlob,
      token,
      endpoint,
      ready: token.status === 'ok' && endpoint.status === 'ok',
    },
  }
}

// -- Cloudflare ZTNA learning + request-path helpers --
// A provider is treated as ZTNA only when it is the configured override
// provider, the dynamically selected tunnel provider, or when a prior
// response/request proved it is behind Cloudflare Access. Plain providers
// never enter either map.
const LEARNED_ZTNA = new Map()
const LEARNED_ZTNA_HOSTNAMES = new Set()

function localSignOutTokenGlobs(config) {
  const globs = new Set()
  const configured = config?.cloudflareAccess?.tokenGlob
  if (typeof configured === 'string' && configured.trim().length > 0) globs.add(configured.trim())
  for (const entry of LEARNED_ZTNA.values()) {
    if (typeof entry?.tokenGlob === 'string' && entry.tokenGlob.length > 0) globs.add(entry.tokenGlob)
  }
  for (const hostname of LEARNED_ZTNA_HOSTNAMES) {
    globs.add(`~/.cloudflared/${hostname}-*-token`)
  }
  return [...globs]
}

function localSignOutBlockedError() {
  const block = localSignOutBlock()
  if (block?.blocked) {
    return new Error(block.message ?? 'Local Cloudflare Access sign-out is running or incomplete; finish it in Model Extensions before using Cloudflare Access.')
  }
  return undefined
}

function ztnaTargetFor({ provider, baseURL, section, config }) {
  const access = cloudflareAccessOf(config, section)
  if (!access.enabled) return undefined
  const overrides = accessOverrides(config)
  const providerBaseURL = baseURL ?? section?.providers?.[provider]?.baseURL
  const fromBase = ztnaFromBaseURL(providerBaseURL)
  const learned = LEARNED_ZTNA.get(provider)
  const isOverrideProvider = provider !== undefined && provider === access.provider
  const learnedByHostname = fromBase !== undefined && LEARNED_ZTNA_HOSTNAMES.has(fromBase.hostname)
  if (!isOverrideProvider && learned === undefined && !learnedByHostname) return undefined

  let hostname = learned?.hostname ?? fromBase?.hostname
  if (hostname === undefined && isOverrideProvider) {
    hostname = access.hostname ?? hostnameFromLoginUrl(overrides.loginUrl ?? access.loginUrl)
  }
  if (hostname === undefined) return undefined

  const derived = ztnaFromBaseURL(`https://${hostname}`) ?? {
    hostname,
    loginUrl: `https://${hostname}`,
    tokenGlob: `~/.cloudflared/${hostname}-*-token`,
  }
  const loginUrl = isOverrideProvider && overrides.loginUrl !== undefined
    ? overrides.loginUrl
    : learned?.loginUrl ?? access.loginUrl ?? derived.loginUrl
  const tokenGlob = isOverrideProvider && overrides.tokenGlob !== undefined
    ? overrides.tokenGlob
    : learned?.tokenGlob ?? access.tokenGlob ?? derived.tokenGlob
  return {
    hostname,
    loginUrl,
    tokenGlob,
    cookieName: overrides.cookieName ?? access.cookieName,
    cloudflaredPath: overrides.cloudflaredPath ?? access.cloudflaredPath,
    acceptEncoding: overrides.acceptEncoding ?? access.acceptEncoding,
  }
}

function learnZtnaTarget({ provider, challenge, baseURL, section, config }) {
  const access = cloudflareAccessOf(config, section)
  if (!access.enabled) return undefined
  const isOverrideProvider = provider !== undefined && provider === access.provider
  const hostname = challenge?.hostname
    ?? ztnaFromBaseURL(baseURL)?.hostname
    ?? hostnameFromChallengeUrl(challenge?.location)
    ?? hostnameFromChallengeUrl(challenge?.url)
    ?? hostnameFromWwwAuth(challenge?.wwwAuth)
    ?? (isOverrideProvider ? hostnameFromLoginUrl(access.loginUrl) : undefined)
  if (typeof hostname !== 'string' || hostname.length === 0) return undefined
  const derived = ztnaFromBaseURL(`https://${hostname}`)
  const entry = {
    hostname,
    loginUrl: derived?.loginUrl ?? `https://${hostname}`,
    tokenGlob: derived?.tokenGlob ?? `~/.cloudflared/${hostname}-*-token`,
  }
  if (typeof provider === 'string' && provider.length > 0) LEARNED_ZTNA.set(provider, entry)
  LEARNED_ZTNA_HOSTNAMES.add(hostname)
  return entry
}

function cloudflareSignInRequired(hostname, reason, mode = 'started') {
  const detail = typeof reason === 'string' && reason.length > 0 ? ` (${reason})` : ''
  if (mode === 'prompted') {
    return new Error(
      `Cloudflare Access sign-in required for "${hostname}"${detail}. ` +
      `A sign-in confirmation prompt or Model Extensions notice was requested in DSH; confirm it to open the plugin's isolated sign-in window, ` +
      `or start sign-in from Model Extensions.`,
    )
  }
  return new Error(
    `Cloudflare Access sign-in required for "${hostname}"${detail}. ` +
    `A sign-in was started in the plugin's isolated browser window; finish signing in there, then retry the request.`,
  )
}

// -- Background Cloudflare sign-in confirmation --
// Background triggers (scheduled model polls, startup, auxiliary requests) must
// not open a browser window by themselves. They record a prompt and open the
// browser only after the user confirms. Explicit user inference and explicit
// model refresh keep the old direct sign-in behavior.
const AUTH_PROMPT_COOLDOWN_MS = 15 * 60 * 1000
const AUTH_PROMPTS = new Map()
const AUTH_QUESTION_ID = 'cloudflare-access-sign-in'
const AUTH_APPROVE_LABEL = 'Open sign-in window (Recommended)'
const AUTH_DECLINE_LABEL = 'Not now'

// The pi-ai adapter does not forward `purpose` into the model fetch options,
// so the request-headers hook records each call's routing metadata briefly for
// the fetch wrapper to consume. Keys include provider and endpoint.
const REQUEST_META_QUEUES = new Map()
const REQUEST_META_MAX_AGE_MS = 60 * 1000

function requestMetaKey(provider, baseURL) {
  const base = typeof baseURL === 'string' ? baseURL.trim().replace(/\/+$/, '') : ''
  return `${String(provider ?? '')}|${base}`
}

function rememberRequestMeta(request) {
  const key = requestMetaKey(request?.provider, request?.baseURL)
  const queue = REQUEST_META_QUEUES.get(key) ?? []
  const now = Date.now()
  const fresh = queue.filter(entry => now - entry.at <= REQUEST_META_MAX_AGE_MS)
  fresh.push({
    sessionId: request?.sessionId,
    purpose: request?.purpose,
    at: now,
  })
  while (fresh.length > 10) fresh.shift()
  REQUEST_META_QUEUES.set(key, fresh)
}

function takeRequestMeta(provider, baseURL) {
  let key = requestMetaKey(provider, baseURL)
  let queue = REQUEST_META_QUEUES.get(key)
  if (queue === undefined) {
    // The adapter's model base URL may differ from the resolved header baseURL
    // by a trailing path; fall back to the same provider's oldest fresh entry.
    const prefix = `${String(provider ?? '')}|`
    for (const [candidateKey, candidateQueue] of REQUEST_META_QUEUES) {
      if (candidateKey.startsWith(prefix) && candidateQueue.length > 0) {
        key = candidateKey
        queue = candidateQueue
        break
      }
    }
  }
  if (queue === undefined || queue.length === 0) return undefined
  const now = Date.now()
  let entry
  while (queue.length > 0) {
    const candidate = queue.shift()
    if (now - candidate.at <= REQUEST_META_MAX_AGE_MS) {
      entry = candidate
      break
    }
  }
  if (queue.length === 0) REQUEST_META_QUEUES.delete(key)
  return entry
}

function manualSignInCommand(target) {
  const binary = findCloudflared({ cloudflaredPath: target.cloudflaredPath }) ?? cachedCloudflaredPath()
  return manualLoginCommand(binary, target.loginUrl)
}

function authPromptSnapshot() {
  const entries = [...AUTH_PROMPTS.values()]
    .filter(entry => entry.state === 'pending' || entry.state === 'notice')
    .sort((left, right) => right.createdAt - left.createdAt)
  const latest = entries[0]
  if (latest === undefined) return undefined
  return {
    hostname: latest.hostname,
    loginUrl: latest.loginUrl,
    message: latest.message,
    manualCommand: latest.manualCommand,
    createdAt: latest.createdAt,
    state: latest.state,
  }
}

function recordAuthPrompt(target, reason, source, loginOptions) {
  const existing = AUTH_PROMPTS.get(target.hostname)
  if (existing !== undefined && existing.state === 'pending') return existing
  const detail = typeof reason === 'string' && reason.length > 0 ? ` (${reason})` : ''
  const manualCommand = manualSignInCommand(target)
  const entry = {
    hostname: target.hostname,
    loginUrl: target.loginUrl,
    reason,
    source,
    loginOptions,
    manualCommand,
    createdAt: Date.now(),
    state: 'pending',
    declinedAt: undefined,
    message: `Cloudflare Access sign-in is needed for "${target.hostname}"${detail}. `
      + "Confirm the DSH prompt to open the plugin's isolated sign-in window, or start sign-in from Model Extensions.",
  }
  AUTH_PROMPTS.set(target.hostname, entry)
  return entry
}

function findIdleRootAgent(ctx, sessionId) {
  const agents = typeof ctx?.get === 'function' ? ctx.get('agents') : ctx?.agents
  if (agents === undefined || agents === null) return undefined
  const isOrdinaryRoot = agent => agent?.session?.header?.origin !== 'subagent'
  const isIdle = agent => agent?.status === 'idle'
  if (sessionId !== undefined && typeof agents.get === 'function') {
    const agent = agents.get(sessionId)
    return agent !== undefined && isOrdinaryRoot(agent) && isIdle(agent) ? agent : undefined
  }
  if (typeof agents.list !== 'function') return undefined
  const candidates = agents.list().filter(agent => isOrdinaryRoot(agent) && isIdle(agent))
  candidates.sort((left, right) =>
    (right.session?.header?.createdAt ?? 0) - (left.session?.header?.createdAt ?? 0))
  return candidates[0]
}

function markAuthPromptNotice(target, reason) {
  const entry = AUTH_PROMPTS.get(target.hostname)
  if (entry === undefined) return
  const detail = typeof reason === 'string' && reason.length > 0 ? ` (${reason})` : ''
  entry.state = 'notice'
  entry.createdAt = Date.now()
  entry.message = `Cloudflare Access sign-in is needed for "${target.hostname}"${detail}. `
    + "Open Model Extensions to start sign-in in the plugin's isolated browser window."
}

async function askForCloudflareSignIn({ ctx, target, logger, sessionId, reason }) {
  const entry = AUTH_PROMPTS.get(target.hostname)
  if (entry === undefined) return false
  const questions = typeof ctx?.get === 'function' ? ctx.get('userQuestions') : ctx?.userQuestions
  const agent = findIdleRootAgent(ctx, sessionId)
  if (agent === undefined || questions === undefined || typeof questions.ask !== 'function') {
    markAuthPromptNotice(target, reason)
    logger?.warn?.(`dsh-cf-ztna-helper: Cloudflare Access sign-in needed for ${target.hostname}; `
      + 'no idle session prompt is available. Open Model Extensions to start sign-in.')
    return false
  }
  const detail = typeof reason === 'string' && reason.length > 0 ? ` (${reason})` : ''
  let answer
  try {
    answer = await questions.ask({
      agent,
      questions: [{
        id: AUTH_QUESTION_ID,
        header: 'Cloudflare Access',
        question: `Cloudflare Access sign-in is needed for "${target.hostname}"${detail}. `
          + "Open the plugin's isolated sign-in window now?",
        options: [
          { label: AUTH_APPROVE_LABEL, description: "Starts cloudflared access login in the plugin's isolated browser window." },
          { label: AUTH_DECLINE_LABEL, description: 'Do not open a window; you can start sign-in later from Model Extensions.' },
        ],
      }],
    })
  } catch (error) {
    markAuthPromptNotice(target, reason)
    const message = error instanceof Error ? error.message : String(error)
    logger?.warn?.(`dsh-cf-ztna-helper: Cloudflare Access sign-in prompt unavailable for ${target.hostname}: ${message}`)
    return false
  }
  const chosen = Array.isArray(answer?.answers)
    ? answer.answers.find(item => item?.id === AUTH_QUESTION_ID)
    : undefined
  const selected = Array.isArray(chosen?.selected) ? chosen.selected : []
  // The Web card may send the label without the "(Recommended)" suffix.
  return selected.some(label => /^open sign-in window/i.test(String(label)))
}

async function confirmBackgroundSignIn({ ctx, target, logger, sessionId, reason }) {
  const entry = AUTH_PROMPTS.get(target.hostname)
  if (entry === undefined || entry.state !== 'pending') return
  const approved = await askForCloudflareSignIn({ ctx, target, logger, sessionId, reason })
  if (AUTH_PROMPTS.get(target.hostname) !== entry) return
  // The prompt may have been dismissed, replaced by a notice, or errored
  // while the user was deciding; only a still-pending prompt may start login.
  if (entry.state !== 'pending') return
  if (!approved) {
    entry.state = 'declined'
    entry.declinedAt = Date.now()
    logger?.info?.(`dsh-cf-ztna-helper: Cloudflare Access sign-in declined for ${target.hostname}`)
    return
  }
  AUTH_PROMPTS.delete(target.hostname)
  logger?.info?.(`dsh-cf-ztna-helper: Cloudflare Access sign-in confirmed for ${target.hostname}`)
  const started = await ensureCloudflareLogin({
    hostname: target.hostname,
    loginUrl: target.loginUrl,
    cloudflaredPath: target.cloudflaredPath,
    logger,
    ...(entry.loginOptions ?? {}),
  })
  if (!started?.ok) {
    const failure = started?.message ?? started?.code ?? 'cloudflared could not be started'
    logger?.warn?.(`dsh-cf-ztna-helper: Cloudflare Access sign-in failed for ${target.hostname}: ${failure}`)
    AUTH_PROMPTS.set(target.hostname, {
      ...entry,
      state: 'notice',
      createdAt: Date.now(),
      message: `Cloudflare Access sign-in could not be started for "${target.hostname}": ${failure}. `
        + 'Open Model Extensions to retry sign-in.',
    })
  }
}

/**
 * Start a Cloudflare Access sign-in. Explicit user actions spawn cloudflared
 * immediately; background triggers only record a prompt and wait for the user.
 */
async function ensureCloudflareSignIn({
  ctx,
  target,
  logger,
  userInitiated = false,
  sessionId,
  source,
  reason,
  loginOptions = {},
}) {
  const blocked = localSignOutBlock()
  if (blocked?.blocked) {
    return {
      ok: false,
      code: blocked.code ?? 'signout-in-progress',
      message: blocked.message,
    }
  }
  const loginBase = {
    hostname: target.hostname,
    loginUrl: target.loginUrl,
    cloudflaredPath: target.cloudflaredPath,
    logger,
    ...loginOptions,
  }
  if (userInitiated) {
    AUTH_PROMPTS.delete(target.hostname)
    return ensureCloudflareLogin(loginBase)
  }
  if (cloudflareLoginRunning(target.hostname)) {
    return ensureCloudflareLogin(loginBase)
  }
  const existing = AUTH_PROMPTS.get(target.hostname)
  if (existing !== undefined && existing.state === 'pending') {
    return { ok: true, code: 'login-confirmation-pending', message: existing.message }
  }
  const cooldownStartedAt = existing?.state === 'declined'
    ? existing.declinedAt ?? existing.createdAt
    : existing?.createdAt
  if (existing !== undefined && cooldownStartedAt !== undefined
    && Date.now() - cooldownStartedAt < AUTH_PROMPT_COOLDOWN_MS) {
    if (existing.state === 'declined') {
      return {
        ok: false,
        code: 'login-declined',
        message: `Cloudflare Access sign-in for ${target.hostname} was declined; `
          + 'start sign-in from Model Extensions.',
      }
    }
    return { ok: false, code: 'login-notice-only', message: existing.message }
  }
  const entry = recordAuthPrompt(target, reason, source, loginOptions)
  void confirmBackgroundSignIn({ ctx, target, logger, sessionId, reason }).catch((error) => {
    logger?.warn?.(`dsh-cf-ztna-helper: Cloudflare Access sign-in prompt failed for ${target.hostname}: `
      + `${error instanceof Error ? error.message : String(error)}`)
  })
  return { ok: true, code: 'login-confirmation-required', message: entry.message }
}

// -- Cloudflare-aware model discovery --
// The Models page "Fetch available models" button calls the server-side
// llm.discoverModels seam. That seam fetches /models directly, without the
// llm-pi-ai/request-headers hook, so it never gets the Cloudflare cookie and
// reports a bare "did not answer with JSON" on an Access login page. Wrapping
// the runtime method here keeps app.asar untouched while giving ZTNA
// endpoints the same cookie, challenge detection, and browser sign-in flow.
const LISTABLE_DISCOVERY_PROTOCOLS = new Set([
  'anthropic-messages',
  'google-generative-ai',
  'openai-completions',
  'openai-responses',
])
const DISCOVERY_MAX_BYTES = 4 * 1024 * 1024
const DISCOVERY_ANTHROPIC_VERSION = '2023-06-01'
const WRAPPED_LLM_DISCOVERY = new WeakSet()
const DISCOVERY_WRAPPER_MARK = Symbol('dsh-cf-ztna-helper-discovery-wrapper')

function discoveryListingUrl(baseURL, api) {
  const base = baseURL.trim().replace(/\/+$/, '')
  if (api === 'google-generative-ai') return `${base}/models?pageSize=1000`
  if (api !== 'anthropic-messages') return `${base}/models`
  const root = base.endsWith('/v1') ? base.slice(0, -3) : base
  return `${root}/v1/models?limit=1000`
}

function discoveryCapacity(...candidates) {
  for (const candidate of candidates) {
    if (typeof candidate === 'number' && Number.isInteger(candidate) && candidate > 0) return candidate
  }
  return undefined
}

function discoveryLabel(...candidates) {
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.length > 0) return candidate
  }
  return undefined
}

function readDiscoveredModels(body, api) {
  const seen = new Set()
  const models = []
  const push = (model) => {
    if (typeof model.id !== 'string' || model.id.length === 0 || seen.has(model.id)) return
    seen.add(model.id)
    models.push(model)
  }
  if (api === 'google-generative-ai') {
    const listed = body?.models
    if (!Array.isArray(listed)) {
      throw new Error('the endpoint\'s model listing has no "models" array; enter this provider\'s models by hand')
    }
    for (const raw of listed) {
      const entry = raw !== null && typeof raw === 'object' ? raw : null
      const methods = entry?.supportedGenerationMethods
      if (Array.isArray(methods) && !methods.includes('generateContent')) continue
      const id = discoveryLabel(entry?.name)?.replace(/^models\//, '')
      if (id === undefined || id.length === 0) continue
      const contextWindow = discoveryCapacity(entry?.inputTokenLimit)
      const maxTokens = discoveryCapacity(entry?.outputTokenLimit)
      push({
        id,
        name: discoveryLabel(entry?.displayName) ?? id,
        ...contextWindow === undefined ? {} : { contextWindow },
        ...maxTokens === undefined ? {} : { maxTokens },
      })
    }
    return models
  }
  const data = body?.data
  let listed
  if (Array.isArray(data)) {
    listed = data.map(raw => ({ raw }))
  } else {
    const map = body?.models
    if (map === null || typeof map !== 'object' || Array.isArray(map)) {
      throw new Error(
        'the endpoint\'s model listing has neither a "data" array nor a "models" object; '
        + 'enter this provider\'s models by hand',
      )
    }
    listed = Object.entries(map)
      .filter(([, raw]) => raw !== null && typeof raw === 'object' && !Array.isArray(raw))
      .map(([key, raw]) => ({ key, raw }))
  }
  for (const { key, raw } of listed) {
    const entry = raw !== null && typeof raw === 'object' ? raw : null
    const id = discoveryLabel(key, entry?.id)
    if (id === undefined) continue
    const name = discoveryLabel(entry?.name, entry?.display_name, entry?.displayName) ?? id
    const contextWindow = discoveryCapacity(
      entry?.contextWindow,
      entry?.context_window,
      entry?.context_length,
      entry?.max_input_tokens,
      entry?.limit?.context,
    )
    const maxTokens = discoveryCapacity(
      entry?.maxOutputTokens,
      entry?.max_output_tokens,
      entry?.maxTokens,
      entry?.max_tokens,
      entry?.limit?.output,
      entry?.top_provider?.max_completion_tokens,
    )
    push({
      id,
      name,
      ...contextWindow === undefined ? {} : { contextWindow },
      ...maxTokens === undefined ? {} : { maxTokens },
    })
  }
  return models
}

function discoveryHeaders(api, cookie, acceptEncoding, apiKey) {
  const headers = new Headers()
  headers.set('accept', 'application/json')
  headers.set('cookie', cookie)
  headers.set('accept-encoding', acceptEncoding)
  if (api === 'anthropic-messages') {
    headers.set('anthropic-version', DISCOVERY_ANTHROPIC_VERSION)
    if (apiKey !== undefined) headers.set('x-api-key', apiKey)
  } else if (api === 'google-generative-ai') {
    if (apiKey !== undefined) headers.set('x-goog-api-key', apiKey)
  } else if (apiKey !== undefined) {
    headers.set('authorization', `Bearer ${apiKey}`)
  }
  return headers
}

async function resolveDiscoveryApiKey(ctx, settings, request) {
  const typed = typeof request.apiKey === 'string' && request.apiKey.trim().length > 0
    ? request.apiKey.trim()
    : undefined
  if (typed !== undefined) return typed
  const provider = request.provider
  const profile = provider !== undefined ? readSection(settings)?.providers?.[provider] : undefined
  const ref = typeof profile?.apiKeyEnv === 'string' && profile.apiKeyEnv.length > 0
    ? profile.apiKeyEnv
    : undefined
  if (ref === undefined) return undefined
  try {
    const credentials = typeof ctx?.get === 'function' ? ctx.get('credentials') : undefined
    const hit = credentials !== undefined ? (await credentials.resolve(ref))?.value : undefined
    if (typeof hit === 'string' && hit.trim().length > 0) return hit.trim()
  } catch {
    // Fall through to the environment fallback.
  }
  const envValue = process.env[ref]
  if (typeof envValue === 'string' && envValue.trim().length > 0) return envValue.trim()
  return undefined
}

async function readDiscoveryText(response, url) {
  const declared = Number(
    typeof response.headers?.get === 'function' ? (response.headers.get('content-length') ?? Number.NaN) : Number.NaN,
  )
  if (Number.isFinite(declared) && declared > DISCOVERY_MAX_BYTES) {
    throw new Error(`${url} answered with more than ${DISCOVERY_MAX_BYTES} bytes`)
  }
  const text = await response.text()
  if (Buffer.byteLength(text, 'utf8') > DISCOVERY_MAX_BYTES) {
    throw new Error(`${url} answered with more than ${DISCOVERY_MAX_BYTES} bytes`)
  }
  return text
}

function discardDiscoveryBody(response) {
  try {
    const cancel = response?.body?.cancel
    if (typeof cancel === 'function') {
      const result = cancel.call(response.body)
      if (result !== undefined && result !== null && typeof result.catch === 'function') result.catch(() => {})
    }
  } catch {
    // Best effort; the response is already being rejected.
  }
}

async function startDiscoveryCloudflareLogin(target, logger) {
  try {
    return await ensureCloudflareLogin({
      hostname: target.hostname,
      loginUrl: target.loginUrl,
      cloudflaredPath: target.cloudflaredPath,
      logger,
    })
  } catch (error) {
    return { ok: false, code: 'spawn-error', message: error instanceof Error ? error.message : String(error) }
  }
}

function cloudflareDiscoverySignInError(target, login, reason) {
  const detail = typeof reason === 'string' && reason.length > 0 ? ` (${reason})` : ''
  if (login?.ok) {
    const download = login?.binarySource === 'downloaded' && typeof login?.binary === 'string'
      ? ` cloudflared was not found on PATH or in the known install locations; the plugin downloaded it to ${login.binary}.`
      : ''
    return new Error(
      `Cloudflare Access sign-in required for "${target.hostname}"${detail}. ` +
      `A sign-in is running or was started in the plugin's isolated browser window; finish signing in there, then retry Fetch available models.` +
      `${download}`,
    )
  }
  const failure = login?.message ?? login?.code ?? 'cloudflared could not be started'
  return new Error(
    `Cloudflare Access sign-in required for "${target.hostname}"${detail}, ` +
    `but the isolated browser sign-in could not be started: ${failure}.`,
  )
}

async function probeZtnaDiscovery({ ctx, settings, logger, config, request, baseURL, target, signal }) {
  const api = request.api ?? 'openai-completions'
  const blocked = localSignOutBlockedError()
  if (blocked !== undefined) throw blocked
  let cookie
  try {
    cookie = cookieForHostname(target.hostname, target.cookieName, target.tokenGlob)
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    const login = await startDiscoveryCloudflareLogin(target, logger)
    throw cloudflareDiscoverySignInError(target, login, reason)
  }
  const url = discoveryListingUrl(baseURL, api)
  const apiKey = await resolveDiscoveryApiKey(ctx, settings, request)
  const headers = discoveryHeaders(api, cookie, target.acceptEncoding ?? 'identity', apiKey)
  let response
  try {
    response = await fetch(url, {
      method: 'GET',
      headers,
      redirect: 'manual',
      ...(signal === undefined ? {} : { signal }),
    })
  } catch (error) {
    if (signal?.aborted) throw new Error('model discovery aborted by caller')
    throw new Error(`could not reach ${url}: ${error instanceof Error ? error.message : String(error)}`)
  }
  const challenge = detectCloudflareAccessChallenge(response)
  if (challenge !== undefined) {
    discardDiscoveryBody(response)
    const section = readSection(settings)
    const learned = learnZtnaTarget({ provider: request.provider, challenge, baseURL, section, config })
    const access = cloudflareAccessOf(config, section)
    const nextTarget = (learned !== undefined
      ? ztnaTargetFor({ provider: request.provider, baseURL, section, config })
      : undefined)
      ?? {
        ...target,
        ...(learned ?? {}),
        cookieName: access.cookieName,
        cloudflaredPath: access.cloudflaredPath,
        acceptEncoding: access.acceptEncoding,
      }
    const login = await startDiscoveryCloudflareLogin(nextTarget, logger)
    throw cloudflareDiscoverySignInError(nextTarget, login, `challenge ${challenge.kind}`)
  }
  if (!response.ok) {
    discardDiscoveryBody(response)
    const suffix = response.status === 401 || response.status === 403 ? '; check the API key' : ''
    throw new Error(`${url} answered ${response.status}${suffix}`)
  }
  const text = await readDiscoveryText(response, url)
  let body
  try {
    body = JSON.parse(text)
  } catch {
    const contentType = typeof response.headers?.get === 'function' ? (response.headers.get('content-type') ?? '') : ''
    const details = [`HTTP ${response.status}`, contentType.length > 0 ? `content-type "${contentType}"` : undefined]
      .filter(part => part !== undefined)
      .join(', ')
    const htmlHint = /html/i.test(contentType)
      ? ' The reply looks like an HTML page; if this endpoint is behind Cloudflare Access, sign in from Model Extensions and retry.'
      : ''
    throw new Error(`${url} did not answer with JSON (${details}).${htmlHint}`)
  }
  return readDiscoveredModels(body, api)
}

async function probeDiscoveryChallenge({ settings, logger, config, request, baseURL, signal }) {
  const api = request.api ?? 'openai-completions'
  if (!LISTABLE_DISCOVERY_PROTOCOLS.has(api)) return undefined
  const url = discoveryListingUrl(baseURL, api)
  let response
  try {
    response = await fetch(url, {
      method: 'GET',
      headers: { accept: 'application/json' },
      redirect: 'manual',
      ...(signal === undefined ? {} : { signal }),
    })
  } catch {
    return undefined
  }
  const challenge = detectCloudflareAccessChallenge(response)
  if (challenge === undefined) {
    discardDiscoveryBody(response)
    return undefined
  }
  discardDiscoveryBody(response)
  const blocked = localSignOutBlockedError()
  if (blocked !== undefined) throw blocked
  const section = readSection(settings)
  const learned = learnZtnaTarget({ provider: request.provider, challenge, baseURL, section, config })
  if (learned === undefined) {
    return new Error(
      `Cloudflare Access challenge detected for ${url} (${challenge.kind}), ` +
      'but the protected hostname could not be derived. Start sign-in from Model Extensions.',
    )
  }
  const access = cloudflareAccessOf(config, section)
  const target = ztnaTargetFor({ provider: request.provider, baseURL, section, config })
    ?? { ...learned, cookieName: access.cookieName, cloudflaredPath: access.cloudflaredPath, acceptEncoding: access.acceptEncoding }
  const login = await startDiscoveryCloudflareLogin(target, logger)
  return cloudflareDiscoverySignInError(target, login, `challenge ${challenge.kind}`)
}

function wrapModelDiscovery(ctx, settings, logger, config) {
  const llm = ctx?.llm
  if (llm === undefined || llm === null || typeof llm.discoverModels !== 'function') return
  if (WRAPPED_LLM_DISCOVERY.has(llm)) return
  WRAPPED_LLM_DISCOVERY.add(llm)
  const original = llm.discoverModels
  const wrapped = async (settingsNs, request, signal) => {
    if (settingsNs !== NS || request === null || typeof request !== 'object') {
      return original.call(llm, settingsNs, request, signal)
    }
    const section = readSection(settings)
    const access = cloudflareAccessOf(config, section)
    if (!access.enabled) return original.call(llm, settingsNs, request, signal)
    const baseURL = typeof request.baseURL === 'string' && request.baseURL.trim().length > 0
      ? request.baseURL.trim()
      : undefined
    const api = request.api ?? 'openai-completions'
    const target = baseURL !== undefined && LISTABLE_DISCOVERY_PROTOCOLS.has(api)
      ? ztnaTargetFor({ provider: request.provider, baseURL, section, config })
      : undefined
    if (target !== undefined) {
      return probeZtnaDiscovery({ ctx, settings, logger, config, request, baseURL, target, signal })
    }
    try {
      return await original.call(llm, settingsNs, request, signal)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (baseURL !== undefined && /did not answer with JSON|answered (?:401|403)/.test(message)) {
        const challengeError = await probeDiscoveryChallenge({ settings, logger, config, request, baseURL, signal })
        if (challengeError !== undefined) throw challengeError
      }
      throw error
    }
  }
  wrapped[DISCOVERY_WRAPPER_MARK] = original
  llm.discoverModels = wrapped
  if (typeof ctx.effect === 'function') {
    ctx.effect(() => () => {
      if (llm.discoverModels === wrapped || llm.discoverModels?.[DISCOVERY_WRAPPER_MARK] === original) {
        llm.discoverModels = original
        WRAPPED_LLM_DISCOVERY.delete(llm)
      }
    }, 'dsh-cf-ztna-helper: Cloudflare-aware model discovery')
  }
}

/**
 * Wrap the fetch handed to pi-ai so every HTTP response is inspected for the
 * two Cloudflare markers, in both redirect modes:
 * - redirect: 'manual' returns the 302 with Location/www-authenticate;
 * - redirect: 'follow' ends at the cloudflareaccess.com HTML page, so
 *   response.url reveals the challenge.
 * Plain endpoints never emit these markers and pass through untouched.
 */
function observingFetch(baseFetch, { provider, baseURL, config, settings, logger, ctx, requestMeta }) {
  const underlying = typeof baseFetch === 'function' ? baseFetch : globalThis.fetch
  return async (input, init) => {
    const response = await underlying(input, init)
    const section = settings !== undefined ? readSection(settings) : undefined
    const access = cloudflareAccessOf(config, section)
    if (!access.enabled) return response
    const challenge = detectCloudflareAccessChallenge(response)
    if (challenge === undefined) return response
    const blocked = localSignOutBlockedError()
    if (blocked !== undefined) throw blocked
    const learned = learnZtnaTarget({ provider, challenge, baseURL, section, config })
    if (learned !== undefined) {
      const userInitiated = requestMeta?.purpose === undefined
      void ensureCloudflareSignIn({
        ctx,
        target: { ...learned, cloudflaredPath: access.cloudflaredPath },
        logger,
        userInitiated,
        sessionId: requestMeta?.sessionId,
        source: 'fetch',
      }).catch(() => {})
      if (!userInitiated) {
        throw new Error(
          `Cloudflare Access challenge detected for "${learned.hostname}" on provider "${provider}". ` +
          "A sign-in confirmation prompt or Model Extensions notice was requested in DSH; confirm it to open the plugin's isolated sign-in window, " +
          'or start sign-in from Model Extensions.',
        )
      }
      throw new Error(
        `Cloudflare Access challenge detected for "${learned.hostname}" on provider "${provider}". ` +
        `A sign-in was started in the plugin's isolated browser window; finish signing in there, then retry the request.`,
      )
    }
    throw new Error(
      `Cloudflare Access challenge detected on provider "${provider}" (${challenge.kind}), ` +
      'but the protected hostname could not be derived. Start sign-in from Model Extensions.',
    )
  }
}

/**
 * Shared by the Cordis service and the loopback bridge route. Derives the
 * login target from an explicit baseURL or the configured loginUrl, starts the
 * fire-and-forget login, and records the hostname as learned ZTNA evidence so
 * the next request knows to inject the cookie.
 */
async function startCloudflareLogin({ config, section, logger, baseURL, options = {}, ctx }) {
  const access = cloudflareAccessOf(config, section)
  if (!access.enabled) {
    return { ok: false, code: 'disabled', message: 'cloudflareAccess.enabled is false' }
  }
  const { userInitiated = false, ...loginOptions } = options
  if (userInitiated === true) allowSignInAfterSignOut()
  const blocked = localSignOutBlock()
  if (blocked?.blocked) {
    return {
      ok: false,
      code: blocked.code ?? 'signout-in-progress',
      message: blocked.message,
    }
  }
  const explicitBaseURL = typeof baseURL === 'string' && baseURL.trim().length > 0 ? baseURL.trim() : undefined
  let target
  let loginUrl
  if (explicitBaseURL !== undefined) {
    target = ztnaFromBaseURL(explicitBaseURL)
    if (target === undefined) {
      return { ok: false, code: 'invalid-base-url', message: `Could not derive a Cloudflare Access hostname from baseURL "${explicitBaseURL}"` }
    }
    loginUrl = target.loginUrl
  } else {
    loginUrl = access.loginUrl
    const hostname = hostnameFromLoginUrl(loginUrl)
    if (hostname === undefined) {
      return { ok: false, code: 'invalid-login-url', message: 'No baseURL was provided and cloudflareAccess.loginUrl is not a valid URL' }
    }
    target = ztnaFromBaseURL(loginUrl) ?? {
      hostname,
      loginUrl: `https://${hostname}`,
      tokenGlob: `~/.cloudflared/${hostname}-*-token`,
    }
  }
  LEARNED_ZTNA_HOSTNAMES.add(target.hostname)
  return ensureCloudflareSignIn({
    ctx,
    target: { ...target, loginUrl, cloudflaredPath: access.cloudflaredPath },
    logger,
    userInitiated: userInitiated === true,
    source: 'service',
    loginOptions,
  })
}

// -- Key Pool 轮询器 --
// 每个 provider 维护一个轮询计数器与逐 Key 健康统计（调用数/失败数/最后错误），
// 供 bridge 健康报表与失败告警使用。
const ROTATORS = new Map()

// 记为「疑似 Key 失效」的错误码：凭据无效 / 配额耗尽 / 限流。
const KEY_SUSPECT_CODES = new Set(['INVALID_CREDENTIAL', 'QUOTA', 'RATE_LIMIT'])

// -- 配额耗尽（QUOTA）冷却 --
// 服务端 429 里带「每周/每月使用上限 … 将在 <时间> 重置」这类消息时，该 Key
// 在重置时间前不会再成功。把它临时移出轮询（pick 跳过），到点自动回到池里。
// 无重置时间时按默认冷却期处理。
const QUOTA_MESSAGE_PATTERN = /quota|usage[\s_-]*limit|insufficient|exceeded|exhausted|使用上限|额度|配额|限额|余额/i
const RESET_TIME_PATTERN = /(\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2})/
const DEFAULT_QUOTA_COOLDOWN_MS = 60 * 60 * 1000

/** 从错误消息解析重置时间；解析失败返回 undefined。接受 '2026-09-09 21:15:14' 这类本地时间。 */
function parseResetAt(message) {
  const match = RESET_TIME_PATTERN.exec(String(message ?? ''))
  if (match === null) return undefined
  const t = Date.parse(match[1].replace(' ', 'T'))
  return Number.isFinite(t) ? t : undefined
}

/**
 * 哨兵：代表「官方模型页保存的主 Key」（凭据库里，settings 只有 apiKeyEnv 引用）。
 * 它永远不是密钥本身；轮到它时插件不覆盖认证头，pi-ai 的正常 auth 流程
 * 会用凭据库里的主 Key。健康视图里只以 masked 标签出现。
 */
const PRIMARY_MODELS_KEY = Symbol('primary-models-key')
const PRIMARY_MODELS_KEY_LABEL = '(模型页主 Key / Models primary key)'

/** 脱敏：保留头尾少量字符，中间打码；短值整体打码。 */
function maskKey(value) {
  if (value === PRIMARY_MODELS_KEY) return PRIMARY_MODELS_KEY_LABEL
  const s = String(value)
  if (s.length <= 8) return s.length === 0 ? '(empty)' : s.slice(0, 1) + '***'
  return s.slice(0, 6) + '…' + s.slice(-4)
}

/**
 * 从抛出的错误里提取 harness 错误码（dsh-llm 的共享 taxonomy）。
 * pi-ai 的流内 error 事件只有 errorMessage 没有 code，这里按
 * dsh-llm-pi-ai classifyPiAiError 的口径做消息级兜底分类（含中文配额文案）。
 */
function errorCodeOf(error) {
  const code = error?.code ?? error?.failure?.code
  if (typeof code === 'string' && code.length > 0) return code
  const message = String(error?.message ?? error?.errorMessage ?? error?.failure?.message ?? '')
  if (message.length === 0) return 'UNKNOWN'
  if (/\b429\b/.test(message) && QUOTA_MESSAGE_PATTERN.test(message)) return 'QUOTA'
  if (QUOTA_MESSAGE_PATTERN.test(message)) return 'QUOTA'
  if (/\b(?:401|403)\b/.test(message)) return 'AUTH'
  if (/\b429\b|rate.?limit/i.test(message)) return 'RATE_LIMIT'
  if (/\b5\d\d\b/.test(message)) return 'SERVER'
  if (/time(?:d)?\s*out|timeout/i.test(message)) return 'TIMEOUT'
  return 'UNKNOWN'
}

/** 该 Key 是否仍在冷却中（QUOTA 移出期）。 */
function isCooling(entry, now = Date.now()) {
  return entry.cooldownUntil !== undefined && entry.cooldownUntil > now
}

class KeyRotator {
  constructor(keys, headerName) {
    this.keys = keys
    this.headerName = headerName
    this.index = 0
    this.stats = keys.map(() => ({ uses: 0, failures: 0, lastErrorCode: undefined, lastFailedAt: undefined, cooldownUntil: undefined }))
  }
  /**
   * 轮询选取下一个可用 Key：跳过冷却中的（QUOTA 移出期）；全部都在冷却时，
   * 退回最早解冻的那个——请求照发（宁可打在快恢复的 Key 上，也不无声丢弃）。
   */
  pick() {
    const now = Date.now()
    let index = -1
    for (let offset = 0; offset < this.keys.length; offset += 1) {
      const candidate = (this.index + offset) % this.keys.length
      if (!isCooling(this.stats[candidate], now)) { index = candidate; break }
    }
    if (index === -1) {
      // 全部冷却：选 cooldownUntil 最早（最先恢复）的
      let earliest = Infinity
      for (let i = 0; i < this.keys.length; i += 1) {
        const until = this.stats[i].cooldownUntil ?? 0
        if (until < earliest) { earliest = until; index = i }
      }
    }
    this.index = (index + 1) % this.keys.length
    this.stats[index].uses += 1
    return { index, headerName: this.headerName, value: this.keys[index] }
  }
  /**
   * 记一次失败。QUOTA（含 429+中文上限文案）时进入冷却：有重置时间用重置
   * 时间，否则默认冷却期；到点 pick 自动把它塞回池里，无需人工干预。
   */
  recordFailure(index, code, message) {
    const entry = this.stats[index]
    if (entry === undefined) return
    entry.failures += 1
    entry.lastErrorCode = code
    entry.lastFailedAt = new Date().toISOString()
    if (code === 'QUOTA') {
      const resetAt = parseResetAt(message)
      // 重置时间已过（服务端时钟偏差/重试旧错误）→ 立即可用；无重置时间 → 默认冷却期
      entry.cooldownUntil = resetAt !== undefined ? resetAt : Date.now() + DEFAULT_QUOTA_COOLDOWN_MS
    }
  }
  /** 记一次成功：清除该 Key 的冷却与疑似状态（额度恢复或误判时自愈）。 */
  recordSuccess(index) {
    const entry = this.stats[index]
    if (entry === undefined) return
    if (entry.cooldownUntil !== undefined || entry.lastErrorCode !== undefined) {
      entry.cooldownUntil = undefined
      entry.lastErrorCode = undefined
    }
  }
  /** 脱敏健康视图（不外发完整 Key）。 */
  health() {
    const now = Date.now()
    return {
      headerName: this.headerName,
      keys: this.keys.map((value, index) => {
        const entry = this.stats[index]
        const cooling = isCooling(entry, now)
        return {
          index,
          masked: maskKey(value),
          primary: value === PRIMARY_MODELS_KEY,
          uses: entry.uses,
          failures: entry.failures,
          lastErrorCode: entry.lastErrorCode,
          lastFailedAt: entry.lastFailedAt,
          suspect: entry.lastErrorCode !== undefined && KEY_SUSPECT_CODES.has(entry.lastErrorCode),
          cooling,
          cooldownUntil: cooling ? new Date(entry.cooldownUntil).toISOString() : undefined,
        }
      }),
    }
  }
}

/**
 * 全量健康快照：{ provider: health }。有 rotator 的用真实统计；已配置
 * keyPool 但尚无请求的（懒加载还没建 rotator），合成零统计视图，让 UI
 * 配置完就能看到面板。不注册 ROTATORS，不影响轮询计数。
 */
export function keyHealthSnapshot(section) {
  const out = {}
  for (const [provider, rotator] of ROTATORS) out[provider] = rotator.health()
  const providers = section?.providers
  if (providers !== undefined && providers !== null) {
    for (const provider of Object.keys(providers)) {
      if (out[provider] !== undefined) continue
      const pool = keyPoolOf(section, provider)
      if (pool === undefined) continue
      out[provider] = new KeyRotator(pool.keys, pool.headerName).health()
    }
  }
  return out
}

/**
 * 从 provider 配置提取 { headerName, keys }；无可用池返回 undefined。
 *
 * 隐式池：官方「模型」页配好提供商（apiKeyEnv 指向凭据库）即视为已启用轮询，
 * 池子的 1 号位就是那把主 Key。主 Key 从不写进 settings.yaml —— 池里放的是
 * PRIMARY_MODELS_KEY 哨兵，轮到它时不覆盖认证头，由 pi-ai 正常 apiKey 流程
 * 使用凭据库里的主 Key。扩展页里手动加的 Key 依次排在后面。
 *
 * 显式关闭：UI 取消勾选会写 keyPool.enabled = false。
 */
function keyPoolOf(section, provider) {
  const profile = section?.providers?.[provider]
  const pool = profile?.keyPool
  if (pool !== undefined && pool !== null && pool.enabled === false) return undefined
  const headerName = typeof pool?.headerName === 'string' && pool.headerName.length > 0
    ? pool.headerName
    : 'Authorization'
  const configuredKeys = Array.isArray(pool?.keys) ? pool.keys : []
  const validKeys = [...new Set(configuredKeys.filter(k => typeof k === 'string' && k.trim().length > 0))]

  const hasPrimaryModelsKey = typeof profile?.apiKeyEnv === 'string' && profile.apiKeyEnv.length > 0
  if (!hasPrimaryModelsKey && validKeys.length === 0) return undefined
  return { headerName, keys: hasPrimaryModelsKey ? [PRIMARY_MODELS_KEY, ...validKeys] : validKeys }
}

/**
 * 获取或创建 provider 的 rotator（配置变化时自动重建）。
 */
function getRotator(section, provider) {
  const pool = keyPoolOf(section, provider)
  if (pool === undefined) { ROTATORS.delete(provider); return undefined }
  const existing = ROTATORS.get(provider)
  if (existing && existing.headerName === pool.headerName &&
      existing.keys.length === pool.keys.length &&
      existing.keys.every((k, i) => k === pool.keys[i])) {
    return existing
  }
  const rotator = new KeyRotator(pool.keys, pool.headerName)
  ROTATORS.set(provider, rotator)
  return rotator
}

// -- 注入逻辑 --
// 每个 snapshot 只包一次；adapter 同样只包一次。WeakSet 让旧 snapshot 可被
// 垃圾回收，且官方重建 snapshot（配置变化）时会再次走到 wrap。
const WRAPPED_ADAPTERS = new WeakSet()
const WRAPPED_SNAPSHOTS = new WeakSet()

/**
 * 从官方 llm-pi-ai settings 的 providers.<route>.headers 里取大小写不敏感的
 * user-agent。官方适配器会把它过滤掉，我们在这里读回并补进最终请求头。
 */
function userAgentOf(section, provider) {
  const headers = section?.providers?.[provider]?.headers
  if (headers === undefined) return undefined
  for (const [headerName, value] of Object.entries(headers)) {
    if (headerName.toLowerCase() === 'user-agent') {
      return typeof value === 'string' && value.length > 0 ? value : undefined
    }
  }
  return undefined
}

/**
 * 把异步流包一层，两种失败都回调 onFailure：
 * 1) 迭代抛错（transport 层异常）；
 * 2) pi-ai 流内 error 事件（429/配额耗尽这类以事件而非异常下发的失败，
 *    形如 {type:'error', error:{errorMessage}}；这是 dsh-llm-pi-ai 错误的
 *    主下发通道，不看事件就会漏记全部额度类失败）。
 * 流正常 done（无 error 事件）时回调 onSuccess 清除冷却。
 * 兼容同步可迭代返回值与 Promise 包装的返回值；其余原样返回（防御接口变化）。
 */
function observeStream(result, onFailure, onSuccess) {
  const attach = (stream) => {
    if (stream === undefined || stream === null || stream[Symbol.asyncIterator] === undefined) return stream
    const iterator = stream[Symbol.asyncIterator]()
    let failed = false
    let done = false
    return {
      [Symbol.asyncIterator]: () => ({
        next: () => iterator.next().then(
          (step) => {
            if (!step.done && step.value !== null && typeof step.value === 'object') {
              if (step.value.type === 'error') {
                failed = true
                onFailure({ message: step.value.error?.errorMessage ?? 'pi-ai stream error event' })
              } else if (step.value.type === 'done') {
                done = true
              }
            }
            if (step.done && !failed) onSuccess?.()
            return step
          },
          (error) => {
            failed = true
            onFailure(error)
            throw error
          },
        ),
        return: (value) => {
          if (!failed && !done) onSuccess?.()
          return typeof iterator.return === 'function' ? iterator.return(value) : Promise.resolve({ done: true, value })
        },
        throw: (error) => {
          if (!failed) { failed = true; onFailure(error) }
          return typeof iterator.throw === 'function' ? iterator.throw(error) : Promise.reject(error)
        },
      }),
    }
  }
  if (result !== null && typeof result === 'object' && typeof result.then === 'function') {
    return result.then(attach)
  }
  return attach(result)
}

// ── 分节读取（dsh 0.2.0：settings.get(ns) 被移除）─────────────────────────────
// 0.2.0 的 SettingsForms 只有 describe/update/replace/mutate；分节现值从
// describe() 的 descriptor.value 读取（不带 redactSecrets 时为未脱敏现值）。
// 老运行时（≤0.1.5）仍有 settings.get：保留直通，语义与从前完全一致
// （每请求现读，支持任意外部热更）。describe() 会投影全部活跃分节，成本
// 较高，因此仅对新 API 路径缓存，settings/document-updated 事件（任何
// 写入都会触发）到来时失效。
let sectionCacheValid = false
let sectionCacheValue

function readSection(settings) {
  if (typeof settings.get === 'function') return settings.get(NS)
  if (sectionCacheValid) return sectionCacheValue
  try {
    const descriptor = settings.describe().find(d => String(d.ns) === String(NS))
    sectionCacheValue = descriptor?.value
  } catch {
    sectionCacheValue = undefined
  }
  sectionCacheValid = true
  return sectionCacheValue
}

function wrapSnapshot(snapshot, settings, logger, config, ctx) {
  if (snapshot === undefined || snapshot.models === undefined) return
  if (WRAPPED_SNAPSHOTS.has(snapshot)) return
  WRAPPED_SNAPSHOTS.add(snapshot)

  const models = snapshot.models
  const originalStreamSimple = models.streamSimple.bind(models)
  models.streamSimple = (model, context, options) => {
    const provider = model?.provider
    // 每次请求只读一次 settings，UA 与 keyPool 共用同一份 section。
    const section = readSection(settings)
    const ua = userAgentOf(section, provider)
    const rotator = getRotator(section, provider)
    const hasUA = ua !== undefined
    const hasKeyPool = rotator !== undefined

    // Key 在调用时提前选定（而不是 transformHeaders 里），这样失败可归因到具体 Key。
    const picked = hasKeyPool ? rotator.pick() : undefined

    const injected = {
      ...(options ?? {}),
      // Observe every pi-ai HTTP response for Cloudflare Access markers, even
      // for providers with no UA/keyPool. Plain endpoints never emit them.
      fetch: observingFetch(options?.fetch, {
        provider,
        baseURL: model?.baseUrl,
        config,
        settings,
        logger,
        ctx,
        requestMeta: takeRequestMeta(provider, model?.baseUrl) ?? {
          sessionId: options?.sessionId,
          purpose: options?.purpose,
        },
      }),
      ...(hasUA || hasKeyPool ? {
        transformHeaders: async (headers) => {
          const result = { ...(headers ?? {}) }
          // UA 补回（官方过滤了 user-agent，我们补进去）
          if (hasUA) result['user-agent'] = ua
          // Key Pool 轮询：注入本次调用预先选定的 Key。PRIMARY_MODELS_KEY
          // 代表官方 Models 页保存的 apiKeyEnv：不写入 headers，让 pi-ai
          // 的正常 apiKey/auth 流程使用该主 Key。
          if (picked !== undefined && picked.value !== PRIMARY_MODELS_KEY) {
            result[picked.headerName] = picked.value
          }
          return result
        },
      } : {}),
    }
    const result = originalStreamSimple(model, context, injected)
    if (picked === undefined) return result
    return observeStream(
      result,
      (error) => {
        const code = errorCodeOf(error)
        const message = String(error?.message ?? error?.errorMessage ?? error?.failure?.message ?? '')
        rotator.recordFailure(picked.index, code, message)
        if (code === 'QUOTA') {
          const entry = rotator.stats[picked.index]
          const until = entry?.cooldownUntil !== undefined ? new Date(entry.cooldownUntil).toISOString() : 'cooldown expires'
          logger?.warn(
            `dsh-cf-ztna-helper: key #${picked.index + 1} (${maskKey(picked.value)}) on "${provider}" hit QUOTA — ` +
            `parked until ${until} and will rejoin the pool automatically`,
          )
        } else if (KEY_SUSPECT_CODES.has(code)) {
          logger?.warn(
            `dsh-cf-ztna-helper: key #${picked.index + 1} (${maskKey(picked.value)}) on "${provider}" ` +
            `failed with ${code} — check/replace this key in the key pool`,
          )
        }
      },
      () => rotator.recordSuccess(picked.index),
    )
  }
}

function wrapAdapter(adapter, settings, logger, config, ctx) {
  if (adapter === undefined || WRAPPED_ADAPTERS.has(adapter)) return
  WRAPPED_ADAPTERS.add(adapter)

  const originalCurrent = adapter.current.bind(adapter)
  adapter.current = () => {
    const snapshot = originalCurrent()
    wrapSnapshot(snapshot, settings, logger, config, ctx)
    return snapshot
  }
  // 注册时可能已经解析过 snapshot（官方 current() 是惰性的，但也可能已生成）
  if (adapter.snapshot !== undefined) wrapSnapshot(adapter.snapshot, settings, logger, config, ctx)
}

// ── 设置桥（供设置侧边栏「模型扩展」分节读写官方 llm-pi-ai 分节）──────────────
// 与旧版相同：loopback-only 的 describe/mutate 端点，让浏览器分节读写官方
// `llm-pi-ai` settings namespace（headers / retryPolicy），无需打官方客户端
// bundle 补丁。
const BRIDGE_PREFIX = '/api/dsh-cf-ztna-helper'
const MAX_JSON_BODY_BYTES = 128 * 1024

function isLoopbackRequest(request) {
  const address = request.socket?.remoteAddress
  if (address !== '127.0.0.1' && address !== '::1' && address !== '::ffff:127.0.0.1') return false
  const host = request.headers.host
  if (typeof host !== 'string') return false
  let hostUrl
  try {
    hostUrl = new URL('http://' + host)
  } catch {
    return false
  }
  if (hostUrl.hostname !== '127.0.0.1' && hostUrl.hostname !== 'localhost' && hostUrl.hostname !== '[::1]') return false
  if (request.headers['sec-fetch-site'] === 'cross-site') return false
  const origin = request.headers.origin
  if (origin === undefined) return true
  try {
    return new URL(origin).host === hostUrl.host
  } catch {
    return false
  }
}

function writeJson(res, status, body) {
  const payload = JSON.stringify(body)
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'referrer-policy': 'no-referrer' })
  res.end(payload)
}

async function readJsonBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    const buffer = chunk
    size += buffer.length
    if (size > MAX_JSON_BODY_BYTES) return undefined
    chunks.push(buffer)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    return undefined
  }
}

function toView(descriptor) {
  return {
    ns: String(descriptor.ns),
    schema: descriptor.schema,
    value: descriptor.value,
    ...descriptor.base === undefined ? {} : { base: descriptor.base },
    ...descriptor.user === undefined ? {} : { user: descriptor.user },
    ...descriptor.secrets === undefined
      ? {}
      : { secrets: descriptor.secrets.map(secret => ({ path: [...secret.path], set: secret.set })) },
    revision: descriptor.revision,
  }
}

function makeBridgeRoutes(settings, config, logger) {
  const allowlisted = () =>
    settings.describe({ redactSecrets: true })
      .filter(descriptor => String(descriptor.ns) === String(NS))
      .map(descriptor => String(descriptor.ns))

  const handlers = {
    async describe(selectedProvider) {
      try {
        const descriptors = settings.describe({ redactSecrets: true })
        const material = localAccessMaterialStatus({
          tokenGlobs: localSignOutTokenGlobs(config),
        })
        const browser = signinBrowserSnapshot()
        const block = localSignOutBlock()
        const signOutStatus = localSignOutStatus()
        return {
          ok: true,
          value: {
            namespaces: allowlisted()
              .map(ns => descriptors.find(descriptor => String(descriptor.ns) === ns))
              .filter(descriptor => descriptor !== undefined)
              .map(toView),
            writable: settings.writable !== false,
            keyHealth: keyHealthSnapshot(readSection(settings)),
            cloudflareAccess: cloudflareAccessOf(config, readSection(settings), selectedProvider),
            authPrompt: authPromptSnapshot(),
            localSignOut: {
              appTokens: material.appTokens,
              orgTokens: material.orgTokens,
              profilePresent: browser.profilePresent,
              activeLogins: activeCloudflareLoginCount(),
              activeBrowserWindows: browser.activeBrowserWindows,
              signInBrowser: browser.signInBrowser,
              blocked: block.blocked === true,
              signInRequired: signOutStatus.signInRequired === true,
            },
          },
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        const stack = error instanceof Error ? error.stack : undefined
        return { ok: false, code: 'internal', message, stack }
      }
    },
    async mutate(request) {
      const body = request
      if (body === null || typeof body !== 'object' || typeof body.ns !== 'string' || !Array.isArray(body.ops)) {
        return { ok: false, code: 'settings-rejected', message: 'malformed bridge settings request' }
      }
      const { ns } = body
      if (!allowlisted().includes(ns)) {
        return { ok: false, code: 'settings-not-exposed', message: `settings namespace "${ns}" is not exposed` }
      }
      const expectedRevision = typeof body.expectedRevision === 'number' ? body.expectedRevision : undefined
      try {
        await settings.mutate(ns, body.ops, expectedRevision)
      } catch (error) {
        if (error instanceof SettingsConflictError) {
          return { ok: false, code: 'settings-conflict', message: error.message }
        }
        const message = error instanceof Error ? error.message : String(error)
        return { ok: false, code: 'internal', message }
      }
      const descriptor = settings.describe({ redactSecrets: true }).find(candidate => String(candidate.ns) === ns)
      if (descriptor === undefined) {
        return { ok: false, code: 'internal', message: `settings namespace "${ns}" was disposed after the mutate` }
      }
      return { ok: true, value: toView(descriptor) }
    },
    async cloudflareLogin(request) {
      const payload = request !== null && typeof request === 'object' ? request : {}
      const baseURL = typeof payload.baseURL === 'string' && payload.baseURL.trim().length > 0
        ? payload.baseURL.trim()
        : undefined
      return startCloudflareLogin({
        config,
        section: readSection(settings),
        logger,
        baseURL,
        options: { userInitiated: true },
      })
    },
    async cloudflareSignout() {
      return {
        ok: true,
        value: await localSignOut({
          tokenGlobs: localSignOutTokenGlobs(config),
          logger,
        }),
      }
    },
    async cloudflareDismissPrompt(request) {
      const payload = request !== null && typeof request === 'object' ? request : {}
      const hostname = typeof payload.hostname === 'string' ? payload.hostname.trim() : ''
      if (hostname.length > 0) {
        const entry = AUTH_PROMPTS.get(hostname)
        if (entry !== undefined) {
          entry.state = 'declined'
          entry.declinedAt = Date.now()
        }
      }
      return { ok: true, dismissed: hostname.length > 0 }
    },
  }

  const guard = (req, res) => {
    if (!isLoopbackRequest(req)) {
      writeJson(res, 403, { error: 'loopback requests only' })
      return false
    }
    if (req.method !== 'POST') {
      writeJson(res, 405, { error: 'method not allowed: ' + (req.method ?? '') })
      return false
    }
    return true
  }

  return [
    {
      kind: 'exact',
      path: `${BRIDGE_PREFIX}/describe`,
      handler: async (req, res) => {
        if (!guard(req, res)) return
        const body = await readJsonBody(req)
        if (body === undefined) {
          writeJson(res, 400, { ok: false, code: 'settings-rejected', message: 'malformed JSON body' })
          return
        }
        const provider = body !== null && typeof body === 'object' && typeof body.provider === 'string' && body.provider.trim().length > 0
          ? body.provider.trim()
          : undefined
        writeJson(res, 200, await handlers.describe(provider))
      },
    },
    {
      kind: 'exact',
      path: `${BRIDGE_PREFIX}/mutate`,
      handler: async (req, res) => {
        if (!guard(req, res)) return
        const body = await readJsonBody(req)
        if (body === undefined) {
          writeJson(res, 400, { ok: false, code: 'settings-rejected', message: 'malformed JSON body' })
          return
        }
        writeJson(res, 200, await handlers.mutate(body))
      },
    },
    {
      kind: 'exact',
      path: `${BRIDGE_PREFIX}/cloudflare-check`,
      handler: async (req, res) => {
        if (!guard(req, res)) return
        const body = await readJsonBody(req)
        if (body === undefined) {
          writeJson(res, 400, { ok: false, code: 'settings-rejected', message: 'malformed JSON body' })
          return
        }
        const provider = body !== null && typeof body === 'object' && typeof body.provider === 'string' && body.provider.trim().length > 0
          ? body.provider.trim()
          : undefined
        try {
          writeJson(res, 200, { ok: true, value: await cloudflareTunnelCheck(config, readSection(settings), provider) })
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          writeJson(res, 200, { ok: false, code: 'internal', message })
        }
      },
    },
    {
      kind: 'exact',
      path: `${BRIDGE_PREFIX}/cloudflare-onboarding`,
      handler: async (req, res) => {
        if (!guard(req, res)) return
        const body = await readJsonBody(req)
        if (body === undefined) {
          writeJson(res, 400, { ok: false, code: 'bad-request', message: 'malformed JSON body' })
          return
        }
        const baseURL = body !== null && typeof body === 'object' && typeof body.baseURL === 'string'
          ? body.baseURL
          : ''
        try {
          writeJson(res, 200, await cloudflareOnboardingStatus(baseURL, config))
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          writeJson(res, 200, { ok: false, code: 'internal', message })
        }
      },
    },
    {
      kind: 'exact',
      path: `${BRIDGE_PREFIX}/cloudflare-login`,
      handler: async (req, res) => {
        if (!guard(req, res)) return
        const body = await readJsonBody(req)
        if (body === undefined) {
          writeJson(res, 400, { ok: false, code: 'bad-request', message: 'malformed JSON body' })
          return
        }
        try {
          const result = await handlers.cloudflareLogin(body)
          if (result.ok) {
            writeJson(res, 200, { ok: true, value: result })
          } else {
            writeJson(res, 200, {
              ok: false,
              code: result.code ?? 'login-failed',
              message: result.message ?? 'Cloudflare Access sign-in could not be started',
            })
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          writeJson(res, 200, { ok: false, code: 'internal', message })
        }
      },
    },
    {
      kind: 'exact',
      path: `${BRIDGE_PREFIX}/cloudflare-signout`,
      handler: async (req, res) => {
        if (!guard(req, res)) return
        const body = await readJsonBody(req)
        if (body === undefined || body === null || typeof body !== 'object' || Array.isArray(body)) {
          writeJson(res, 400, { ok: false, code: 'bad-request', message: 'malformed JSON body' })
          return
        }
        try {
          const result = await handlers.cloudflareSignout()
          writeJson(res, 200, result)
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          writeJson(res, 200, { ok: false, code: 'signout-failed', message })
        } finally {
          AUTH_PROMPTS.clear()
        }
      },
    },
    {
      kind: 'exact',
      path: `${BRIDGE_PREFIX}/cloudflare-prompt-dismiss`,
      handler: async (req, res) => {
        if (!guard(req, res)) return
        const body = await readJsonBody(req)
        if (body === undefined) {
          writeJson(res, 400, { ok: false, code: 'bad-request', message: 'malformed JSON body' })
          return
        }
        try {
          writeJson(res, 200, await handlers.cloudflareDismissPrompt(body))
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          writeJson(res, 200, { ok: false, code: 'internal', message })
        }
      },
    },
  ]
}

// The plugin may be installed with a nested copy of dsh-llm-pi-ai (for example
// when the host is on a newer prerelease). In that case `instanceof PiAiAdapter`
// is false even though the host adapter is the correct implementation, and the
// old scan silently skipped it — making key rotation appear completely dead.
// Keep instanceof as the fast path, but also recognize the stable adapter seam.
function isPiAiAdapter(adapter) {
  return adapter instanceof PiAiAdapter || (
    adapter !== undefined && adapter !== null &&
    typeof adapter.current === 'function' &&
    typeof adapter.stream === 'function' &&
    typeof adapter.providerInfo === 'function'
  )
}

export function apply(ctx, config = {}) {
  const scan = () => {
    for (const registration of ctx.llm.adapters.values()) {
      if (isPiAiAdapter(registration?.adapter)) {
        wrapAdapter(registration.adapter, ctx.settings, ctx.logger, config, ctx)
      }
    }
  }
  // 官方适配器可能先于本插件注册（scan 立即覆盖），也可能后注册
  // （llm/adapters-updated 事件覆盖）；两者都处理。
  scan()
  ctx.on('llm/adapters-updated', scan)

  const access = cloudflareAccessOf(config, readSection(ctx.settings))
  if (access.enabled) {
    ctx.on('llm-pi-ai/request-headers', (request, headers, next) => {
      const target = ztnaTargetFor({
        provider: request.provider,
        baseURL: request.baseURL,
        section: readSection(ctx.settings),
        config,
      })
      if (target === undefined) {
        rememberRequestMeta(request)
        return next()
      }
      const blocked = localSignOutBlockedError()
      if (blocked !== undefined) throw blocked
      let cookie
      try {
        cookie = cookieForHostname(target.hostname, target.cookieName, target.tokenGlob)
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error)
        // Ordinary conversation requests are explicit user inference; auxiliary
        // requests (purpose set) run in the background and must prompt first.
        const userInitiated = request.purpose === undefined
        // Fire-and-forget: do not await the browser login/prompt. The failed
        // request is not retried (locked decision 3); the next request succeeds.
        void ensureCloudflareSignIn({
          ctx,
          target,
          logger: ctx.logger,
          userInitiated,
          sessionId: request.sessionId,
          source: 'request',
          reason,
        }).catch(() => {})
        throw cloudflareSignInRequired(
          target.hostname,
          reason,
          userInitiated ? 'started' : 'prompted',
        )
      }
      headers.set('cookie', cookie)
      // DSH's undici fetch asks for gzip/deflate by default; the tunnel +
      // oMLX streaming path terminates when that compressed response is
      // combined with node's default User-Agent. Identity keeps SSE plain.
      headers.set('accept-encoding', target.acceptEncoding)
      // Record routing metadata only after cookie injection succeeds. A failed
      // hook never reaches fetch, so recording earlier would leave a stale
      // purpose for the next request and could misclassify its sign-in mode.
      rememberRequestMeta(request)
      return next()
    })
    // The Models page probe uses the runtime's discovery method, not the
    // request-headers hook. Wrap it for ZTNA endpoints so it sends the cookie
    // and starts browser sign-in with an actionable error.
    wrapModelDiscovery(ctx, ctx.settings, ctx.logger, config)
  }

  // Optional in-process capability for other plugins (pollmodels). Optional and
  // safe when absent: callers use ctx.get(...) and fall back to no hook.
  const cloudflareService = {
    detectChallenge: (response) => detectCloudflareAccessChallenge(response),
    ztnaFromBaseURL: (baseURL) => ztnaFromBaseURL(baseURL),
    cookieForHostname: (hostname, cookieName, tokenGlob) => cookieForHostname(hostname, cookieName, tokenGlob),
    ensureLogin: async (request = {}) => {
      const payload = request !== null && typeof request === 'object' ? request : {}
      const { baseURL, ...options } = payload
      return startCloudflareLogin({
        config,
        section: readSection(ctx.settings),
        logger: ctx.logger,
        baseURL,
        options,
        ctx,
      })
    },
  }
  if (typeof ctx.effect === 'function' && typeof ctx.provide === 'function') {
    ctx.effect(() => ctx.provide('llmPiAiHeadersCloudflare', cloudflareService), 'dsh-cf-ztna-helper: Cloudflare Access service')
  }

  // settings 有任何写入（headers/keyPool 编辑、模型页保存）就丢掉分节缓存，
  // 下一次请求/bridge describe 重新投影。
  ctx.on('settings/document-updated', () => { sectionCacheValid = false })

  // 标准客户端桥（设置侧边栏「模型扩展」分节）：读写官方 llm-pi-ai 分节的
  // headers 字段。additive，不打官方客户端 bundle 补丁。
  ctx.inject(['webServer', 'settings'], (sctx) => {
    sctx.effect(() => {
      const disposers = makeBridgeRoutes(sctx.settings, config, ctx.logger).map(route => sctx.webServer.register(route))
      return () => {
        for (const dispose of disposers) dispose()
      }
    }, 'dsh-cf-ztna-helper: settings bridge')
  })

  ctx.logger.info('dsh-cf-ztna-helper: UA/header injector active (official llm-pi-ai adapter kept)' +
    (access.enabled
      ? access.provider
        ? `; Cloudflare Access cookie for "${access.provider}" (auto ZTNA sign-in)`
        : '; Cloudflare Access enabled (no tunnel provider detected yet)'
      : ''))
}
