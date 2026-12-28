/**
 * dsh-llm-pi-ai-headers — 保留官方适配器的 User-Agent 注入器。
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
  cloudflaredServiceStatus,
  cookieForHostname,
  decodeJwtPayload,
  detectCloudflareAccessChallenge,
  ensureCloudflareLogin,
  findCloudflared,
  hostnameFromChallengeUrl,
  hostnameFromLoginUrl,
  hostnameFromWwwAuth,
  newestAccessTokenFile,
  readAccessTokenFromFile,
  ztnaFromBaseURL,
} from './cloudflare-ztna.mjs'

export const name = 'llm-pi-ai-headers'
export const inject = ['llm', 'settings']

const NS = 'llm-pi-ai'

// Kinsman4249 fork: Cloudflare Access cookie injection for a tunnel-backed
// provider. The token file is read on every request, so a renewed token is
// picked up without editing configuration or restarting DSH.
const ACCESS_DEFAULTS = Object.freeze({
  enabled: true,
  provider: 'omlx-tunnel',
  tokenGlob: '~/.cloudflared/inference.ethanantonio.com-*-token',
  cookieName: 'CF_Authorization',
  loginUrl: 'https://inference.ethanantonio.com',
  acceptEncoding: 'identity',
  originUrl: 'http://127.0.0.1:8000/v1/models',
})

function cloudflareAccessOf(config) {
  const overrides = accessOverrides(config)
  if (!overrides.enabled) return { enabled: false }
  return {
    enabled: true,
    provider: overrides.provider ?? ACCESS_DEFAULTS.provider,
    tokenGlob: overrides.tokenGlob ?? ACCESS_DEFAULTS.tokenGlob,
    cookieName: overrides.cookieName ?? ACCESS_DEFAULTS.cookieName,
    loginUrl: overrides.loginUrl ?? ACCESS_DEFAULTS.loginUrl,
    acceptEncoding: overrides.acceptEncoding ?? ACCESS_DEFAULTS.acceptEncoding,
    originUrl: overrides.originUrl ?? ACCESS_DEFAULTS.originUrl,
    cloudflaredPath: overrides.cloudflaredPath,
  }
}

// Explicit cloudflareAccess overrides. When a field is omitted, the request
// path derives it from the provider baseURL (or falls back to the legacy
// omlx-tunnel defaults so the existing tunnel check keeps working).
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

export function cloudflareAccessCookie(config) {
  const access = cloudflareAccessOf(config)
  if (!access.enabled) return undefined
  const file = newestAccessTokenFile(access.tokenGlob)
  if (file === undefined) {
    throw new Error(`Cloudflare Access token file not found for pattern "${access.tokenGlob}"; run cloudflared access login ${access.loginUrl}`)
  }
  const token = readAccessTokenFromFile(file)
  let payload
  try {
    payload = decodeJwtPayload(token)
  } catch {
    throw new Error(`Cloudflare Access token file "${path.basename(file)}" is not a valid JWT; run cloudflared access login ${access.loginUrl}`)
  }
  const exp = typeof payload.exp === 'number' ? payload.exp : undefined
  if (exp === undefined) {
    throw new Error(`Cloudflare Access token has no expiry; run cloudflared access login ${access.loginUrl}`)
  }
  if (exp <= Math.floor(Date.now() / 1000) + 30) {
    throw new Error(`Cloudflare Access token expired; run cloudflared access login ${access.loginUrl}`)
  }
  return `${access.cookieName}=${token}`
}

function accessTokenStatus(access) {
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

async function originStatus(access) {
  try {
    const response = await fetch(access.originUrl, { signal: AbortSignal.timeout(5000) })
    const ok = response.status === 200 || response.status === 401
    return { ok, detail: `HTTP ${response.status} from ${access.originUrl}` }
  } catch (error) {
    return { ok: false, detail: `${access.originUrl} unreachable: ${error.message}` }
  }
}

export async function cloudflareTunnelCheck(config) {
  const access = cloudflareAccessOf(config)
  if (!access.enabled) {
    return {
      summary: 'needs attention',
      checks: [{ name: 'Access injection', status: 'attention', detail: 'cloudflareAccess.enabled is false' }],
      guidance: ['Enable cloudflareAccess in the plugin row config.'],
      settings: access,
    }
  }

  const binary = findCloudflared({ cloudflaredPath: access.cloudflaredPath })
  const service = cloudflaredServiceStatus()
  const metrics = await tunnelMetricsStatus()
  const token = accessTokenStatus(access)
  const origin = await originStatus(access)
  const checks = []

  if (binary) {
    let version = ''
    try {
      const result = spawnSync(binary, ['--version'], { encoding: 'utf8', timeout: 3000 })
      if (result.status === 0) version = (result.stdout || '').trim().split('\n')[0]
    } catch {
      // Version is optional detail.
    }
    checks.push({ name: 'cloudflared binary', status: 'ok', detail: `${binary}${version ? ` (${version})` : ''}` })
  } else {
    checks.push({ name: 'cloudflared binary', status: 'missing', detail: 'cloudflared not found in the platform search paths or PATH' })
  }
  checks.push({ name: 'cloudflared launch agent', status: service.running ? 'ok' : 'attention', detail: service.detail })
  checks.push({
    name: 'tunnel connections',
    status: metrics.haConnections === undefined ? 'unknown' : metrics.haConnections >= 1 ? 'ok' : 'attention',
    detail: metrics.haConnections === undefined
      ? 'metrics unavailable on 127.0.0.1:20241-20245'
      : `${metrics.haConnections} HA connection(s) on metrics port ${metrics.port}`,
  })
  checks.push({ name: 'Access token', status: token.status === 'ok' ? 'ok' : 'attention', detail: token.detail })
  checks.push({ name: 'local origin', status: origin.ok ? 'ok' : 'attention', detail: origin.detail })

  const guidance = []
  if (!binary) {
    guidance.push('cloudflared is required. Install the official Cloudflare Tunnel client from https://github.com/cloudflare/cloudflared/releases or brew install cloudflared. The verified macOS setup uses /Applications/Cloudflared.app and launch agent com.cloudflare.cloudflared.')
  }
  if (process.platform === 'darwin' && !service.running && binary) {
    guidance.push('Load or start the Cloudflare Tunnel launch agent com.cloudflare.cloudflared. If it is loaded, restart it with launchctl kickstart -k gui/<uid>/com.cloudflare.cloudflared.')
  }
  if (metrics.haConnections === undefined) {
    guidance.push('Tunnel metrics are unavailable; make sure cloudflared is running and its metrics server is on 127.0.0.1:20241-20245.')
  } else if (metrics.haConnections < 1) {
    guidance.push('Tunnel has zero HA connections; restart com.cloudflare.cloudflared and check ProtonVPN split tunneling / LAN route.')
  }
  if (token.status !== 'ok') {
    guidance.push(`Run cloudflared access login ${access.loginUrl} to create or refresh the Access token file.`)
  }
  if (!origin.ok) {
    guidance.push('Local origin is unhealthy; check oMLX is listening on port 8000.')
  }

  const ready = binary !== undefined && service.running && metrics.haConnections >= 1 && token.status === 'ok' && origin.ok
  return { summary: ready ? 'ready' : 'needs attention', checks, guidance, settings: access }
}

// -- Cloudflare ZTNA learning + request-path helpers --
// A provider is treated as ZTNA only when it is the configured override
// provider (default omlx-tunnel) or when a prior response/request proved it is
// behind Cloudflare Access. Plain providers never enter either map.
const LEARNED_ZTNA = new Map()
const LEARNED_ZTNA_HOSTNAMES = new Set()

function ztnaTargetFor({ provider, baseURL, section, config }) {
  const access = cloudflareAccessOf(config)
  if (!access.enabled) return undefined
  const overrides = accessOverrides(config)
  const providerBaseURL = baseURL ?? section?.providers?.[provider]?.baseURL
  const fromBase = ztnaFromBaseURL(providerBaseURL)
  const learned = LEARNED_ZTNA.get(provider)
  const isOverrideProvider = provider === access.provider
  const learnedByHostname = fromBase !== undefined && LEARNED_ZTNA_HOSTNAMES.has(fromBase.hostname)
  if (!isOverrideProvider && learned === undefined && !learnedByHostname) return undefined

  let hostname = learned?.hostname ?? fromBase?.hostname
  if (hostname === undefined && isOverrideProvider) {
    hostname = hostnameFromLoginUrl(overrides.loginUrl ?? access.loginUrl)
  }
  if (hostname === undefined) return undefined

  const derived = ztnaFromBaseURL(`https://${hostname}`) ?? {
    hostname,
    loginUrl: `https://${hostname}`,
    tokenGlob: `~/.cloudflared/${hostname}-*-token`,
  }
  const loginUrl = isOverrideProvider && overrides.loginUrl !== undefined
    ? overrides.loginUrl
    : learned?.loginUrl ?? derived.loginUrl
  const tokenGlob = isOverrideProvider && overrides.tokenGlob !== undefined
    ? overrides.tokenGlob
    : learned?.tokenGlob ?? derived.tokenGlob
  return {
    hostname,
    loginUrl,
    tokenGlob,
    cookieName: overrides.cookieName ?? access.cookieName,
    cloudflaredPath: overrides.cloudflaredPath ?? access.cloudflaredPath,
    acceptEncoding: overrides.acceptEncoding ?? access.acceptEncoding,
  }
}

function learnZtnaTarget({ provider, challenge, baseURL, config }) {
  const access = cloudflareAccessOf(config)
  if (!access.enabled) return undefined
  const isOverrideProvider = provider === access.provider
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

function cloudflareSignInRequired(hostname, loginUrl, reason) {
  const detail = typeof reason === 'string' && reason.length > 0 ? ` (${reason})` : ''
  return new Error(
    `Cloudflare Access sign-in required for "${hostname}"${detail}. ` +
    `A browser sign-in was started; finish signing in, then retry the request. ` +
    `If no browser opened, run: cloudflared access login ${loginUrl}`,
  )
}

/**
 * Wrap the fetch handed to pi-ai so every HTTP response is inspected for the
 * two Cloudflare markers, in both redirect modes:
 * - redirect: 'manual' returns the 302 with Location/www-authenticate;
 * - redirect: 'follow' ends at the cloudflareaccess.com HTML page, so
 *   response.url reveals the challenge.
 * Plain endpoints never emit these markers and pass through untouched.
 */
function observingFetch(baseFetch, { provider, baseURL, config, logger }) {
  const underlying = typeof baseFetch === 'function' ? baseFetch : globalThis.fetch
  return async (input, init) => {
    const response = await underlying(input, init)
    const access = cloudflareAccessOf(config)
    if (!access.enabled) return response
    const challenge = detectCloudflareAccessChallenge(response)
    if (challenge === undefined) return response
    const learned = learnZtnaTarget({ provider, challenge, baseURL, config })
    if (learned !== undefined) {
      ensureCloudflareLogin({
        hostname: learned.hostname,
        loginUrl: learned.loginUrl,
        cloudflaredPath: access.cloudflaredPath,
        logger,
      }).catch(() => {})
      throw new Error(
        `Cloudflare Access challenge detected for "${learned.hostname}" on provider "${provider}". ` +
        `A browser sign-in was started; finish signing in, then retry the request. ` +
        `If no browser opened, run: cloudflared access login ${learned.loginUrl}`,
      )
    }
    throw new Error(
      `Cloudflare Access challenge detected on provider "${provider}" (${challenge.kind}), ` +
      `but the protected hostname could not be derived. Run: cloudflared access login <loginUrl>`,
    )
  }
}

/**
 * Shared by the Cordis service and the loopback bridge route. Derives the
 * login target from an explicit baseURL or the configured loginUrl, starts the
 * fire-and-forget login, and records the hostname as learned ZTNA evidence so
 * the next request knows to inject the cookie.
 */
async function startCloudflareLogin({ config, logger, baseURL, options = {} }) {
  const access = cloudflareAccessOf(config)
  if (!access.enabled) {
    return { ok: false, code: 'disabled', message: 'cloudflareAccess.enabled is false' }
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
  return ensureCloudflareLogin({
    hostname: target.hostname,
    loginUrl,
    cloudflaredPath: access.cloudflaredPath,
    logger,
    ...options,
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

function wrapSnapshot(snapshot, settings, logger, config) {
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
      fetch: observingFetch(options?.fetch, { provider, baseURL: model?.baseUrl, config, logger }),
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
            `llm-pi-ai-headers: key #${picked.index + 1} (${maskKey(picked.value)}) on "${provider}" hit QUOTA — ` +
            `parked until ${until} and will rejoin the pool automatically`,
          )
        } else if (KEY_SUSPECT_CODES.has(code)) {
          logger?.warn(
            `llm-pi-ai-headers: key #${picked.index + 1} (${maskKey(picked.value)}) on "${provider}" ` +
            `failed with ${code} — check/replace this key in the key pool`,
          )
        }
      },
      () => rotator.recordSuccess(picked.index),
    )
  }
}

function wrapAdapter(adapter, settings, logger, config) {
  if (adapter === undefined || WRAPPED_ADAPTERS.has(adapter)) return
  WRAPPED_ADAPTERS.add(adapter)

  const originalCurrent = adapter.current.bind(adapter)
  adapter.current = () => {
    const snapshot = originalCurrent()
    wrapSnapshot(snapshot, settings, logger, config)
    return snapshot
  }
  // 注册时可能已经解析过 snapshot（官方 current() 是惰性的，但也可能已生成）
  if (adapter.snapshot !== undefined) wrapSnapshot(adapter.snapshot, settings, logger, config)
}

// ── 设置桥（供设置侧边栏「模型扩展」分节读写官方 llm-pi-ai 分节）──────────────
// 与旧版相同：loopback-only 的 describe/mutate 端点，让浏览器分节读写官方
// `llm-pi-ai` settings namespace（headers / retryPolicy），无需打官方客户端
// bundle 补丁。
const BRIDGE_PREFIX = '/api/dsh-llm-pi-ai-headers'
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
    async describe() {
      try {
        const descriptors = settings.describe({ redactSecrets: true })
        return {
          ok: true,
          value: {
            namespaces: allowlisted()
              .map(ns => descriptors.find(descriptor => String(descriptor.ns) === ns))
              .filter(descriptor => descriptor !== undefined)
              .map(toView),
            writable: settings.writable !== false,
            keyHealth: keyHealthSnapshot(readSection(settings)),
            cloudflareAccess: cloudflareAccessOf(config),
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
      return startCloudflareLogin({ config, logger, baseURL })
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
        writeJson(res, 200, await handlers.describe())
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
        try {
          writeJson(res, 200, { ok: true, value: await cloudflareTunnelCheck(config) })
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
        wrapAdapter(registration.adapter, ctx.settings, ctx.logger, config)
      }
    }
  }
  // 官方适配器可能先于本插件注册（scan 立即覆盖），也可能后注册
  // （llm/adapters-updated 事件覆盖）；两者都处理。
  scan()
  ctx.on('llm/adapters-updated', scan)

  const access = cloudflareAccessOf(config)
  if (access.enabled) {
    ctx.on('llm-pi-ai/request-headers', (request, headers, next) => {
      const target = ztnaTargetFor({
        provider: request.provider,
        baseURL: request.baseURL,
        section: readSection(ctx.settings),
        config,
      })
      if (target === undefined) return next()
      let cookie
      try {
        cookie = cookieForHostname(target.hostname, target.cookieName, target.tokenGlob)
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error)
        // Fire-and-forget: do not await the browser login. The failed request
        // is not retried (locked decision 3); the next request succeeds.
        ensureCloudflareLogin({
          hostname: target.hostname,
          loginUrl: target.loginUrl,
          cloudflaredPath: target.cloudflaredPath,
          logger: ctx.logger,
        }).catch(() => {})
        throw cloudflareSignInRequired(target.hostname, target.loginUrl, reason)
      }
      headers.set('cookie', cookie)
      // DSH's undici fetch asks for gzip/deflate by default; the tunnel +
      // oMLX streaming path terminates when that compressed response is
      // combined with node's default User-Agent. Identity keeps SSE plain.
      headers.set('accept-encoding', target.acceptEncoding)
      return next()
    })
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
      return startCloudflareLogin({ config, logger: ctx.logger, baseURL, options })
    },
  }
  if (typeof ctx.effect === 'function' && typeof ctx.provide === 'function') {
    ctx.effect(() => ctx.provide('llmPiAiHeadersCloudflare', cloudflareService), 'llm-pi-ai-headers: Cloudflare Access service')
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
    }, 'llm-pi-ai-headers: settings bridge')
  })

  ctx.logger.info('llm-pi-ai-headers: UA/header injector active (official llm-pi-ai adapter kept)' +
    (access.enabled ? `; Cloudflare Access cookie for "${access.provider}" (auto ZTNA sign-in)` : ''))
}
