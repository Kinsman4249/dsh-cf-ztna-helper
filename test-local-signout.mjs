/**
 * Tests for local Cloudflare Access sign-out and the isolated sign-in browser.
 * Spawn, filesystem, platform, and bridge seams are injected or pointed at temp
 * directories; no real browser, cloudflared, or user profile is touched.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import {
  activeCloudflareLoginCount,
  cancelCloudflareLogins,
  ensureCloudflareLogin,
} from './plugin/cloudflare-ztna.mjs'
import { apply } from './plugin/llm-pi-ai.mjs'
import {
  closeSigninBrowserForHostname,
  detectSigninBrowser,
  launchSigninBrowser,
  signinBrowserProfileDir,
  signinBrowserProfileRoot,
  suppressedBrowserEnvironment,
} from './plugin/signin-browser.mjs'
import {
  allowSignInAfterSignOut,
  localAccessMaterialStatus,
  localSignOut,
  localSignOutBlock,
} from './plugin/local-signout.mjs'

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-signout-'))
  t.after(() => {
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {
      // Temp cleanup is best effort.
    }
  })
  return dir
}

function makeJwt(exp) {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url')
  const payload = Buffer.from(JSON.stringify({ exp, email: 'test@example.test', type: 'app' })).toString('base64url')
  return `${header}.${payload}.fake-signature`
}

function makeLogger() {
  const infoMessages = []
  const warnMessages = []
  return {
    info: (message) => infoMessages.push(String(message)),
    warn: (message) => warnMessages.push(String(message)),
    infoMessages,
    warnMessages,
  }
}

function fakeChild() {
  const child = new EventEmitter()
  child.stdout = new EventEmitter()
  child.stderr = new EventEmitter()
  child.pid = 424242
  child.unrefCalled = false
  child.killCalls = []
  child.unref = () => { child.unrefCalled = true }
  const originalEmit = child.emit.bind(child)
  child.emit = (event, ...args) => {
    if (event === 'exit') {
      child.exitCode = args[0] ?? 0
      child.signalCode = args[1] ?? null
    }
    return originalEmit(event, ...args)
  }
  child.kill = (signal) => {
    child.killCalls.push(signal ?? 'SIGTERM')
    child.emit('exit', null, signal ?? 'SIGTERM')
    return true
  }
  return child
}

function makeFakeSpawn(children, options = {}) {
  const calls = []
  let index = 0
  const spawn = (command, args, spawnOptions) => {
    calls.push({ command, args, options: spawnOptions })
    if (options.throwError !== undefined) throw options.throwError
    const child = children[Math.min(index, children.length - 1)]
    index += 1
    return child
  }
  return { spawn, calls }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function emitLoginUrl(child, spawnInfo, url) {
  const deadline = Date.now() + 2000
  while (spawnInfo.calls.length === 0 && Date.now() < deadline) await sleep(2)
  await sleep(2)
  child.stderr.emit('data', `Opening browser: ${url}/cdn-cgi/access/cli?token=abc\n`)
}

const FAKE_BROWSER = { id: 'chrome', name: 'Google Chrome', path: '/fake/chrome', kind: 'chromium' }
const ESRCH = () => {
  const error = new Error('gone')
  error.code = 'ESRCH'
  throw error
}

function makeContext({ providers = {}, withRoutes = false, withService = false } = {}) {
  const store = { 'llm-pi-ai': { providers } }
  const handlers = new Map()
  const routes = []
  const provided = {}
  const settings = {
    get: (ns) => store[String(ns)],
    describe: () => [{ ns: 'llm-pi-ai', value: store['llm-pi-ai'], schema: {} }],
  }
  const ctx = {
    llm: { adapters: new Map() },
    settings,
    logger: makeLogger(),
    get: () => undefined,
    on: (event, handler) => { handlers.set(event, handler) },
    inject: (deps, callback) => {
      if (!withRoutes) return
      callback({
        settings,
        effect: (cb) => cb(),
        webServer: {
          register: (route) => {
            routes.push(route)
            return () => {}
          },
        },
      })
    },
  }
  if (withService) {
    ctx.effect = (cb) => cb()
    ctx.provide = (name, value) => {
      provided[name] = value
      return () => { delete provided[name] }
    }
  }
  return { ctx, handlers, routes, provided }
}

function makeReq({ method = 'POST', remoteAddress = '127.0.0.1', host = '127.0.0.1:4321', body, rawBody } = {}) {
  const chunks = rawBody !== undefined
    ? [Buffer.from(rawBody)]
    : body !== undefined
      ? [Buffer.from(JSON.stringify(body))]
      : []
  return {
    method,
    socket: { remoteAddress },
    headers: { host },
    async *[Symbol.asyncIterator]() {
      for (const chunk of chunks) yield chunk
    },
  }
}

function makeRes() {
  const res = {
    status: undefined,
    headers: undefined,
    payload: undefined,
    writeHead(status, headers) {
      res.status = status
      res.headers = headers
    },
    end(payload) {
      res.payload = payload
    },
  }
  return res
}

function parsePayload(res) {
  try {
    return JSON.parse(res.payload)
  } catch {
    return undefined
  }
}

// -- token cleanup --
test('localSignOut removes app/org tokens, companions, glob matches, and symlinks while preserving unrelated files', async (t) => {
  const dir = tempDir(t)
  const home = path.join(dir, 'home')
  const cloudflared = path.join(home, '.cloudflared')
  const tokensDir = path.join(dir, 'external-tokens')
  fs.mkdirSync(cloudflared, { recursive: true })
  fs.mkdirSync(tokensDir, { recursive: true })
  const token = makeJwt(Math.floor(Date.now() / 1000) + 3600)
  const app = path.join(cloudflared, 'app.example.test-kid-token')
  const org = path.join(cloudflared, 'team.cloudflareaccess.com-org-token')
  const appLock = app + '.lock'
  const appUrl = app + '.url'
  const orgLock = org + '.lock'
  const outsideTarget = path.join(dir, 'outside-target-token')
  const symlinkToken = path.join(cloudflared, 'linked.example.test-kid-token')
  const preservedCert = path.join(cloudflared, 'cert.pem')
  const preservedConfig = path.join(cloudflared, 'config.yml')
  const preservedTunnel = path.join(cloudflared, 'tunnel.json')
  const preservedDir = path.join(cloudflared, 'directory-token')
  const external = path.join(tokensDir, 'external.example.test-kid-token')
  const externalLock = external + '.lock'
  const wrapper = path.join(tokensDir, 'wrapper.json')
  const unrelatedJson = path.join(tokensDir, 'notes.json')
  const externalSymlink = path.join(tokensDir, 'external-link-token')
  fs.writeFileSync(app, token)
  fs.writeFileSync(org, token)
  fs.writeFileSync(appLock, '')
  fs.writeFileSync(appUrl, 'https://example.test')
  fs.writeFileSync(orgLock, '')
  fs.writeFileSync(outsideTarget, token)
  fs.symlinkSync(outsideTarget, symlinkToken)
  fs.writeFileSync(preservedCert, 'cert')
  fs.writeFileSync(preservedConfig, 'config')
  fs.writeFileSync(preservedTunnel, '{"tunnel":"id"}')
  fs.mkdirSync(preservedDir)
  fs.writeFileSync(external, token)
  fs.writeFileSync(externalLock, '')
  fs.writeFileSync(wrapper, JSON.stringify({ token }))
  fs.writeFileSync(unrelatedJson, JSON.stringify({ other: true }))
  fs.symlinkSync(outsideTarget, externalSymlink)

  const options = {
    env: {},
    homeDir: home,
    tokenGlobs: [
      path.join(tokensDir, '*-token'),
      path.join(tokensDir, '*.json'),
      path.join(tokensDir, '*'),
    ],
    sleep: async () => {},
    deleteRetries: 1,
    deleteRetryDelayMs: 1,
  }
  const first = await localSignOut(options)
  assert.equal(first.complete, true)
  assert.deepEqual(first.tokensRemoved, { app: 4, org: 1 })
  assert.equal(first.companionsRemoved, 4)
  assert.equal(first.profileRemoved, false)
  assert.deepEqual(first.warnings, [])
  assert.equal(fs.existsSync(app), false)
  assert.equal(fs.existsSync(org), false)
  assert.equal(fs.existsSync(appLock), false)
  assert.equal(fs.existsSync(appUrl), false)
  assert.equal(fs.existsSync(orgLock), false)
  assert.equal(fs.existsSync(symlinkToken), false)
  assert.equal(fs.existsSync(outsideTarget), true)
  assert.equal(fs.existsSync(preservedCert), true)
  assert.equal(fs.existsSync(preservedConfig), true)
  assert.equal(fs.existsSync(preservedTunnel), true)
  assert.equal(fs.existsSync(preservedDir), true)
  assert.equal(fs.existsSync(external), false)
  assert.equal(fs.existsSync(externalLock), false)
  assert.equal(fs.existsSync(wrapper), false)
  assert.equal(fs.existsSync(unrelatedJson), true)
  assert.equal(fs.existsSync(externalSymlink), true)
  assert.equal(localSignOutBlock().blocked, true)
  assert.equal(localSignOutBlock().code, 'signin-required-after-signout')

  // Idempotent rerun: nothing remains to clear and no error is reported.
  const second = await localSignOut(options)
  assert.equal(second.complete, true)
  assert.deepEqual(second.tokensRemoved, { app: 0, org: 0 })
  assert.equal(second.companionsRemoved, 0)
  assert.equal(second.profileRemoved, false)
  assert.deepEqual(second.warnings, [])
  assert.equal(localSignOutBlock().code, 'signin-required-after-signout')
  assert.equal(allowSignInAfterSignOut(), true)
  assert.equal(localSignOutBlock().blocked, false)

  // Windows-style USERPROFILE resolution for read-only counts.
  const winHome = path.join(dir, 'win-home')
  fs.mkdirSync(path.join(winHome, '.cloudflared'), { recursive: true })
  fs.writeFileSync(path.join(winHome, '.cloudflared', 'win.example.test-kid-token'), token)
  const counts = localAccessMaterialStatus({ env: { USERPROFILE: winHome }, tokenGlobs: [] })
  assert.equal(counts.appTokens, 1)
  assert.equal(counts.orgTokens, 0)
})

// -- browser detection, launch arguments, and profile isolation --
test('detectSigninBrowser follows Windows Edge, Chrome, Firefox order and platform paths', () => {
  const winEnv = {
    'ProgramFiles(x86)': 'C:\\Program Files (x86)',
    ProgramFiles: 'C:\\Program Files',
    LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local',
    PATH: '',
  }
  const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
  const chrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
  const firefox = 'C:\\Program Files\\Mozilla Firefox\\firefox.exe'
  assert.equal(detectSigninBrowser({ platform: 'win32', env: winEnv, existsSync: (p) => p === edge || p === chrome }).id, 'edge')
  assert.equal(detectSigninBrowser({ platform: 'win32', env: winEnv, existsSync: (p) => p === chrome || p === firefox }).id, 'chrome')
  assert.equal(detectSigninBrowser({ platform: 'win32', env: winEnv, existsSync: (p) => p === firefox }).id, 'firefox')
  assert.equal(detectSigninBrowser({ platform: 'win32', env: winEnv, existsSync: () => false }), undefined)

  assert.equal(
    detectSigninBrowser({
      platform: 'darwin',
      env: {},
      existsSync: (p) => p === '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    }).id,
    'chrome',
  )
  const linux = detectSigninBrowser({
    platform: 'linux',
    env: { PATH: '/opt/bin' },
    existsSync: (p) => p === '/opt/bin/chromium' || p === '/opt/bin/firefox',
  })
  assert.equal(linux.id, 'chromium')
  assert.equal(linux.kind, 'chromium')
})

test('launchSigninBrowser keeps path spaces in single arguments, uses separate profiles, and isolates Firefox', async (t) => {
  const dir = tempDir(t)
  const home = path.join(dir, 'home with spaces')
  const browser = { id: 'chrome', name: 'Google Chrome', path: '/opt/Google Chrome/chrome', kind: 'chromium' }
  const childA = fakeChild()
  const childB = fakeChild()
  const spawn = makeFakeSpawn([childA, childB])
  const first = launchSigninBrowser({
    hostname: 'one.example.test',
    url: 'https://one.example.test/cdn-cgi/access/cli?token=abc',
    browser,
    platform: 'linux',
    env: {},
    homeDir: home,
    spawn: spawn.spawn,
  })
  assert.equal(first.ok, true)
  assert.equal(spawn.calls[0].command, '/opt/Google Chrome/chrome')
  assert.equal(spawn.calls[0].args.length, 5)
  assert.ok(spawn.calls[0].args[0].startsWith('--user-data-dir='))
  assert.ok(spawn.calls[0].args[0].includes('home with spaces'))
  assert.equal(spawn.calls[0].args[4], 'https://one.example.test/cdn-cgi/access/cli?token=abc')
  assert.equal(spawn.calls[0].options.shell, undefined)
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(first.profileDir).mode & 0o777, 0o700)
  }

  const second = launchSigninBrowser({
    hostname: 'two.example.test',
    url: 'https://two.example.test/cdn-cgi/access/cli?token=abc',
    browser,
    platform: 'linux',
    env: {},
    homeDir: home,
    spawn: spawn.spawn,
  })
  assert.equal(second.ok, true)
  assert.notEqual(second.profileDir, first.profileDir)
  assert.equal(
    signinBrowserProfileDir({ browserId: 'chrome', hostname: 'one.example.test', env: {}, homeDir: home }),
    first.profileDir,
  )

  const firefoxChild = fakeChild()
  const firefoxSpawn = makeFakeSpawn([firefoxChild])
  const firefox = launchSigninBrowser({
    hostname: 'firefox.example.test',
    url: 'https://firefox.example.test/cdn-cgi/access/cli?token=abc',
    browser: { id: 'firefox', name: 'Mozilla Firefox', path: '/opt/Firefox/firefox', kind: 'firefox' },
    platform: 'linux',
    env: {},
    homeDir: home,
    spawn: firefoxSpawn.spawn,
  })
  assert.equal(firefox.ok, true)
  assert.deepEqual(firefoxSpawn.calls[0].args.slice(0, 3), ['-profile', firefox.profileDir, '-no-remote'])
  assert.equal(firefoxSpawn.calls[0].args[3], 'https://firefox.example.test/cdn-cgi/access/cli?token=abc')

  childA.emit('exit', 0, null)
  childB.emit('exit', 0, null)
  firefoxChild.emit('exit', 0, null)
})

test('suppressedBrowserEnvironment removes all PATH case variants and uses the empty login path as cwd', (t) => {
  const dir = tempDir(t)
  const home = path.join(dir, 'home')
  const env = { PATH: '/usr/bin', Path: '/usr/local/bin', path: '/bin', BROWSER: 'firefox', HOME: home }
  const suppressed = suppressedBrowserEnvironment({ env, homeDir: home })
  assert.equal(suppressed.env.PATH, path.join(home, '.dsh', 'cache', 'dsh-cf-ztna-helper', 'login-path'))
  assert.equal(Object.keys(suppressed.env).filter((key) => /^path$/i.test(key)).length, 1)
  assert.equal(suppressed.env.Path, undefined)
  assert.equal(suppressed.env.path, undefined)
  assert.equal(suppressed.env.BROWSER, 'firefox')
  assert.equal(suppressed.cwd, suppressed.env.PATH)
  assert.equal(fs.existsSync(suppressed.loginPath), true)
})

// -- login URL timeout and browser launch failure --
test('isolated login returns login-url-timeout and browser-launch-error without falling back', async (t) => {
  const dir = tempDir(t)
  const base = {
    browser: FAKE_BROWSER,
    killProcess: ESRCH,
    closeTimeoutMs: 5,
    homeDir: dir,
    existsSync: () => true,
    autoDownload: false,
  }
  const timeoutChild = fakeChild()
  const timeoutSpawn = makeFakeSpawn([timeoutChild])
  const timeout = await ensureCloudflareLogin({
    hostname: 'timeout-signout.example.test',
    loginUrl: 'https://timeout-signout.example.test',
    cloudflaredPath: '/fake/cloudflared',
    spawn: timeoutSpawn.spawn,
    browserSpawn: makeFakeSpawn([fakeChild()]).spawn,
    ...base,
    urlTimeoutMs: 10,
  })
  assert.equal(timeout.ok, false)
  assert.equal(timeout.code, 'login-url-timeout')
  assert.equal(timeoutChild.killCalls.length, 1)

  const failureChild = fakeChild()
  const failureSpawn = makeFakeSpawn([failureChild])
  const failureBrowserSpawn = makeFakeSpawn([fakeChild()], { throwError: new Error('browser boom') })
  const failurePromise = ensureCloudflareLogin({
    hostname: 'browser-fail-signout.example.test',
    loginUrl: 'https://browser-fail-signout.example.test',
    cloudflaredPath: '/fake/cloudflared',
    spawn: failureSpawn.spawn,
    browserSpawn: failureBrowserSpawn.spawn,
    ...base,
  })
  await emitLoginUrl(failureChild, failureSpawn, 'https://browser-fail-signout.example.test')
  const failure = await failurePromise
  assert.equal(failure.ok, false)
  assert.equal(failure.code, 'browser-launch-error')
  assert.match(failure.message, /browser boom/)
  assert.equal(failureChild.killCalls.length, 1)
  assert.equal(failureBrowserSpawn.calls.length, 1)
})

// -- cancellation --
test('cancelCloudflareLogins kills cloudflared, closes the tracked browser, clears the lock, and resolves canceled', async (t) => {
  const dir = tempDir(t)
  const cloudChild = fakeChild()
  const browserChild = fakeChild()
  const cloudSpawn = makeFakeSpawn([cloudChild])
  const browserSpawn = makeFakeSpawn([browserChild])
  const loginPromise = ensureCloudflareLogin({
    hostname: 'cancel.example.test',
    loginUrl: 'https://cancel.example.test',
    cloudflaredPath: '/fake/cloudflared',
    spawn: cloudSpawn.spawn,
    browserSpawn: browserSpawn.spawn,
    browser: FAKE_BROWSER,
    killProcess: ESRCH,
    closeTimeoutMs: 5,
    homeDir: dir,
    existsSync: () => true,
    autoDownload: false,
  })
  await emitLoginUrl(cloudChild, cloudSpawn, 'https://cancel.example.test')
  const started = await loginPromise
  assert.equal(started.code, 'login-started')
  assert.equal(activeCloudflareLoginCount(), 1)

  const canceled = await cancelCloudflareLogins({
    killProcess: () => { browserChild.emit('exit', null, 'SIGTERM') },
    closeTimeoutMs: 5,
  })
  assert.equal(canceled.loginsCanceled, 1)
  assert.equal(canceled.browsersClosed, 1)
  assert.deepEqual(canceled.warnings, [])
  assert.equal(cloudChild.killCalls.length, 1)
  assert.equal((await started.completion).code, 'canceled')
  assert.equal(activeCloudflareLoginCount(), 0)
})

// -- Windows process-tree termination --
test('Windows browser close uses taskkill /PID /T /F without a shell and waits for exit', async (t) => {
  const dir = tempDir(t)
  const child = fakeChild()
  const spawn = makeFakeSpawn([child])
  const launched = launchSigninBrowser({
    hostname: 'win-close.example.test',
    url: 'https://win-close.example.test/cdn-cgi/access/cli?token=abc',
    browser: { id: 'edge', name: 'Microsoft Edge', path: 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe', kind: 'chromium' },
    platform: 'win32',
    env: { SystemRoot: 'C:\\Windows' },
    homeDir: dir,
    spawn: spawn.spawn,
  })
  assert.equal(launched.ok, true)
  let captured
  const closed = await closeSigninBrowserForHostname('win-close.example.test', {
    platform: 'win32',
    env: { SystemRoot: 'C:\\Windows' },
    spawnSync: (command, args, options) => {
      captured = { command, args, options }
      child.emit('exit', 0, null)
      return { status: 0 }
    },
    closeTimeoutMs: 5,
  })
  assert.equal(closed.closed, true)
  assert.equal(captured.command, path.win32.join('C:\\Windows', 'System32', 'taskkill.exe'))
  assert.deepEqual(captured.args, ['/PID', '424242', '/T', '/F'])
  assert.equal(captured.options.shell, undefined)
  assert.equal(captured.options.windowsHide, true)
})

// -- locked profile partial result and fail-closed behavior --
test('locked profile reports incomplete cleanup, blocks sign-in, and clears after a successful retry', async (t) => {
  const dir = tempDir(t)
  const home = path.join(dir, 'home')
  const tokensDir = path.join(dir, 'tokens')
  fs.mkdirSync(tokensDir, { recursive: true })
  const profileRoot = signinBrowserProfileRoot({ env: {}, homeDir: home })
  fs.mkdirSync(path.join(profileRoot, 'chrome', 'abc'), { recursive: true })
  fs.writeFileSync(path.join(profileRoot, 'chrome', 'abc', 'Cookies'), 'locked')
  const lockedFs = {
    readdirSync: (...args) => fs.readdirSync(...args),
    lstatSync: (...args) => fs.lstatSync(...args),
    statSync: (...args) => fs.statSync(...args),
    readFileSync: (...args) => fs.readFileSync(...args),
    unlinkSync: (...args) => fs.unlinkSync(...args),
    rmSync: () => {
      const error = new Error('profile locked')
      error.code = 'EBUSY'
      throw error
    },
  }
  const partial = await localSignOut({
    env: {},
    homeDir: home,
    fsImpl: lockedFs,
    sleep: async () => {},
    deleteRetries: 1,
    deleteRetryDelayMs: 1,
  })
  assert.equal(partial.complete, false)
  assert.equal(partial.profileRemoved, false)
  assert.ok(partial.warnings.length > 0)
  assert.equal(localSignOutBlock().blocked, true)
  assert.equal(localSignOutBlock().code, 'signout-incomplete')

  const host = 'blocked.example.test'
  const token = makeJwt(Math.floor(Date.now() / 1000) + 3600)
  fs.writeFileSync(path.join(tokensDir, `${host}-kid-token`), token)
  const config = {
    cloudflareAccess: {
      enabled: true,
      provider: 'ztna-blocked',
      tokenGlob: path.join(tokensDir, `${host}-*-token`),
      loginUrl: `https://${host}`,
      cloudflaredPath: '/fake/cloudflared',
    },
  }
  const { ctx, handlers, provided } = makeContext({
    providers: { 'ztna-blocked': { baseURL: `https://${host}/v1` } },
    withService: true,
  })
  let originalDiscoveryCalls = 0
  ctx.llm.discoverModels = async () => {
    originalDiscoveryCalls += 1
    return []
  }
  apply(ctx, config)
  const handler = handlers.get('llm-pi-ai/request-headers')
  const headers = new Headers()
  assert.throws(
    () => handler({ provider: 'ztna-blocked', baseURL: `https://${host}/v1` }, headers, () => {}),
    /Finish local sign-out in Model Extensions/,
  )
  assert.equal(headers.get('cookie'), null)
  await assert.rejects(
    () => ctx.llm.discoverModels('llm-pi-ai', {
      provider: 'ztna-blocked',
      baseURL: `https://${host}/v1`,
      api: 'openai-completions',
    }),
    /Finish local sign-out in Model Extensions/,
  )
  assert.equal(originalDiscoveryCalls, 0)

  const blockedSpawn = makeFakeSpawn([fakeChild()])
  const blockedLogin = await ensureCloudflareLogin({
    hostname: host,
    loginUrl: `https://${host}`,
    cloudflaredPath: '/fake/cloudflared',
    spawn: blockedSpawn.spawn,
    browser: FAKE_BROWSER,
    existsSync: () => true,
    autoDownload: false,
  })
  assert.equal(blockedLogin.ok, false)
  assert.equal(blockedLogin.code, 'signout-incomplete')
  assert.equal(blockedSpawn.calls.length, 0)

  // Successful retry clears the lock, removes the profile and token, and
  // restores normal cookie injection.
  const recovered = await localSignOut({
    env: {},
    homeDir: home,
    tokenGlobs: [path.join(tokensDir, `${host}-*-token`)],
    sleep: async () => {},
    deleteRetries: 1,
    deleteRetryDelayMs: 1,
  })
  assert.equal(recovered.complete, true)
  assert.equal(recovered.profileRemoved, true)
  assert.equal(localSignOutBlock().blocked, true)
  assert.equal(localSignOutBlock().code, 'signin-required-after-signout')
  fs.writeFileSync(path.join(tokensDir, `${host}-kid-token`), token)
  const blockedAfterSignoutHeaders = new Headers()
  assert.throws(
    () => handler({ provider: 'ztna-blocked', baseURL: `https://${host}/v1` }, blockedAfterSignoutHeaders, () => {}),
    /Start sign-in from Model Extensions/,
  )
  assert.equal(blockedAfterSignoutHeaders.get('cookie'), null)
  const service = provided.llmPiAiHeadersCloudflare
  const explicitCloudChild = fakeChild()
  const explicitCloudSpawn = makeFakeSpawn([explicitCloudChild])
  const explicitBrowserChild = fakeChild()
  const explicitBrowserSpawn = makeFakeSpawn([explicitBrowserChild])
  const explicitPromise = service.ensureLogin({
    baseURL: `https://${host}/v1`,
    userInitiated: true,
    spawn: explicitCloudSpawn.spawn,
    browserSpawn: explicitBrowserSpawn.spawn,
    browser: FAKE_BROWSER,
    killProcess: ESRCH,
    closeTimeoutMs: 5,
    homeDir: home,
    existsSync: () => true,
    autoDownload: false,
  })
  await emitLoginUrl(explicitCloudChild, explicitCloudSpawn, `https://${host}`)
  const explicitStarted = await explicitPromise
  assert.equal(explicitStarted.ok, true)
  assert.equal(explicitStarted.code, 'login-started')
  assert.equal(localSignOutBlock().blocked, false)
  explicitCloudChild.emit('exit', 0, null)
  const restoredHeaders = new Headers()
  handler({ provider: 'ztna-blocked', baseURL: `https://${host}/v1` }, restoredHeaders, () => {})
  assert.match(restoredHeaders.get('cookie') ?? '', /^CF_Authorization=/)
  assert.equal(restoredHeaders.get('accept-encoding'), 'identity')
})

// -- serialization --
test('concurrent sign-out requests serialize and keep sign-in blocked while running', async (t) => {
  const dir = tempDir(t)
  const home = path.join(dir, 'home')
  const events = []
  const options = {
    env: {},
    homeDir: home,
    tokenGlobs: [],
    sleep: async () => {},
    cancelLogins: async () => {
      events.push('cancel-start')
      await sleep(20)
      events.push('cancel-end')
      return { loginsCanceled: 0, browsersClosed: 0, warnings: [] }
    },
    closeBrowsers: async () => ({ browsersClosed: 0, warnings: [] }),
    deleteProfiles: async () => ({ removed: false, present: false, warnings: [] }),
  }
  const first = localSignOut(options)
  assert.equal(localSignOutBlock().blocked, true)
  assert.equal(localSignOutBlock().code, 'signout-in-progress')
  const second = localSignOut(options)
  const [one, two] = await Promise.all([first, second])
  assert.equal(one.complete, true)
  assert.equal(two.complete, true)
  assert.deepEqual(events, ['cancel-start', 'cancel-end', 'cancel-start', 'cancel-end'])
  assert.equal(localSignOutBlock().blocked, true)
  assert.equal(localSignOutBlock().code, 'signin-required-after-signout')
  assert.equal(allowSignInAfterSignOut(), true)
  assert.equal(localSignOutBlock().blocked, false)
})

// -- bridge route guards, describe shape, prompt clearing, and partial cleanup --
test('cloudflare-signout bridge route guards requests, clears prompts, and reports partial cleanup', async (t) => {
  const dir = tempDir(t)
  const home = path.join(dir, 'home')
  const previousHome = process.env.HOME
  const previousUserProfile = process.env.USERPROFILE
  process.env.HOME = home
  process.env.USERPROFILE = home
  t.after(() => {
    if (previousHome === undefined) delete process.env.HOME
    else process.env.HOME = previousHome
    if (previousUserProfile === undefined) delete process.env.USERPROFILE
    else process.env.USERPROFILE = previousUserProfile
  })
  const cloudflared = path.join(home, '.cloudflared')
  fs.mkdirSync(cloudflared, { recursive: true })
  const token = makeJwt(Math.floor(Date.now() / 1000) + 3600)
  fs.writeFileSync(path.join(cloudflared, 'team.cloudflareaccess.com-org-token'), token)
  const profileRoot = signinBrowserProfileRoot({ env: process.env })
  fs.mkdirSync(path.join(profileRoot, 'chrome', 'abc'), { recursive: true })
  fs.writeFileSync(path.join(profileRoot, 'chrome', 'abc', 'Cookies'), 'profile-data')

  const host = 'route.example.test'
  const config = {
    cloudflareAccess: {
      enabled: true,
      provider: 'ztna-route',
      loginUrl: `https://${host}`,
      cloudflaredPath: '/fake/cloudflared',
    },
  }
  const { ctx, handlers, routes } = makeContext({
    providers: { 'ztna-route': { baseURL: `https://${host}/v1` } },
    withRoutes: true,
  })
  apply(ctx, config)
  const describeRoute = routes.find((candidate) => candidate.path === '/api/dsh-cf-ztna-helper/describe')
  const signoutRoute = routes.find((candidate) => candidate.path === '/api/dsh-cf-ztna-helper/cloudflare-signout')
  assert.ok(describeRoute !== undefined)
  assert.ok(signoutRoute !== undefined)

  // A background request records a prompt, then describe exposes only counts.
  const requestHandler = handlers.get('llm-pi-ai/request-headers')
  assert.throws(
    () => requestHandler({ provider: 'ztna-route', baseURL: `https://${host}/v1`, purpose: 'session-title' }, new Headers(), () => {}),
    /Cloudflare Access sign-in required/,
  )
  fs.writeFileSync(path.join(cloudflared, 'route.example.test-kid-token'), token)
  fs.writeFileSync(path.join(cloudflared, 'route.example.test-kid-token.lock'), '')
  const described = makeRes()
  await describeRoute.handler(makeReq({ body: {} }), described)
  assert.equal(described.status, 200)
  const describedPayload = parsePayload(described)
  assert.equal(describedPayload.ok, true)
  assert.ok(describedPayload.value.authPrompt !== undefined)
  const local = describedPayload.value.localSignOut
  assert.equal(local.appTokens, 1)
  assert.equal(local.orgTokens, 1)
  assert.equal(local.profilePresent, true)
  assert.equal(local.activeLogins, 0)
  assert.equal(local.activeBrowserWindows, 0)
  assert.ok(local.signInBrowser === null || typeof local.signInBrowser.name === 'string')
  assert.equal(local.blocked, false)
  assert.equal(described.payload.includes(token), false)
  assert.equal(described.payload.includes('route.example.test-kid-token'), false)
  assert.equal(described.payload.includes('Cookies'), false)

  // Guards: loopback only, POST only, and valid JSON object body.
  const forbidden = makeRes()
  await signoutRoute.handler(makeReq({ remoteAddress: '10.0.0.5', body: {} }), forbidden)
  assert.equal(forbidden.status, 403)
  const wrongMethod = makeRes()
  await signoutRoute.handler(makeReq({ method: 'GET', body: {} }), wrongMethod)
  assert.equal(wrongMethod.status, 405)
  const badJson = makeRes()
  await signoutRoute.handler(makeReq({ rawBody: '{bad' }), badJson)
  assert.equal(badJson.status, 400)
  const arrayBody = makeRes()
  await signoutRoute.handler(makeReq({ body: [] }), arrayBody)
  assert.equal(arrayBody.status, 400)

  // Success clears tokens, profile, and the pending prompt.
  const success = makeRes()
  await signoutRoute.handler(makeReq({ body: {} }), success)
  assert.equal(success.status, 200)
  const successPayload = parsePayload(success)
  assert.equal(successPayload.ok, true)
  assert.equal(successPayload.value.complete, true)
  assert.deepEqual(successPayload.value.tokensRemoved, { app: 1, org: 1 })
  assert.equal(successPayload.value.companionsRemoved, 1)
  assert.equal(successPayload.value.profileRemoved, true)
  assert.equal(fs.existsSync(cloudflared + '/route.example.test-kid-token'), false)
  assert.equal(fs.existsSync(profileRoot), false)
  const afterSuccess = makeRes()
  await describeRoute.handler(makeReq({ body: {} }), afterSuccess)
  const afterPayload = parsePayload(afterSuccess)
  assert.equal(afterPayload.value.authPrompt, undefined)
  assert.equal(afterPayload.value.localSignOut.appTokens, 0)
  assert.equal(afterPayload.value.localSignOut.orgTokens, 0)
  assert.equal(afterPayload.value.localSignOut.profilePresent, false)
  assert.equal(afterPayload.value.localSignOut.blocked, true)
  assert.equal(afterPayload.value.localSignOut.signInRequired, true)

  // A symlink profile root is refused without following it; partial cleanup
  // is reported as incomplete and blocks sign-in until a retry succeeds.
  fs.writeFileSync(path.join(cloudflared, 'route.example.test-kid-token'), token)
  const outside = path.join(dir, 'outside-profile')
  fs.mkdirSync(outside, { recursive: true })
  fs.mkdirSync(path.dirname(profileRoot), { recursive: true })
  fs.symlinkSync(outside, profileRoot)
  const partialRes = makeRes()
  await signoutRoute.handler(makeReq({ body: {} }), partialRes)
  assert.equal(partialRes.status, 200)
  const partialPayload = parsePayload(partialRes)
  assert.equal(partialPayload.ok, true)
  assert.equal(partialPayload.value.complete, false)
  assert.equal(partialPayload.value.profileRemoved, false)
  assert.ok(partialPayload.value.warnings.length > 0)
  assert.equal(fs.existsSync(outside), true)
  const blockedDescribe = makeRes()
  await describeRoute.handler(makeReq({ body: {} }), blockedDescribe)
  assert.equal(parsePayload(blockedDescribe).value.localSignOut.profilePresent, true)
  assert.equal(parsePayload(blockedDescribe).value.localSignOut.blocked, true)
  assert.equal(parsePayload(blockedDescribe).value.localSignOut.signInRequired, false)

  fs.unlinkSync(profileRoot)
  const retry = makeRes()
  await signoutRoute.handler(makeReq({ body: {} }), retry)
  assert.equal(retry.status, 200)
  assert.equal(parsePayload(retry).value.complete, true)
  assert.equal(localSignOutBlock().code, 'signin-required-after-signout')
  assert.equal(allowSignInAfterSignOut(), true)
  assert.equal(localSignOutBlock().blocked, false)
})
