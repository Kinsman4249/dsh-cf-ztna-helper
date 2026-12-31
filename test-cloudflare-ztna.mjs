/**
 * Tests for the Cloudflare Access (ZTNA) layer. No real browser, real
 * cloudflared download, or live profile/token file is touched: spawn, fetch,
 * platform, arch, probe, and token paths are injected or pointed at temp dirs.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { EventEmitter } from 'node:events'
import {
  CLOUDFLARED_ASSETS,
  CLOUDFLARED_DOWNLOAD_BASE,
  CLOUDFLARED_VERSION,
  cachedCloudflaredPath,
  cloudflaredAssetFor,
  cloudflaredServiceStatus,
  cookieForHostname,
  detectCloudflareAccessChallenge,
  downloadCloudflared,
  ensureCloudflareLogin,
  extractCloudflaredFromTgz,
  findCloudflared,
  loginEnvironment,
  manualLoginCommand,
  resolveCloudflaredInfo,
  sha256Hex,
  verifySha256,
  ztnaFromBaseURL,
} from './plugin/cloudflare-ztna.mjs'
import { apply, cloudflareOnboardingStatus, cloudflareTunnelCheck } from './plugin/llm-pi-ai.mjs'

// -- helpers --
function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-ztna-'))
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
  const payload = Buffer.from(JSON.stringify({
    exp,
    email: 'test@example.test',
    type: 'app',
    iss: 'https://team.cloudflareaccess.com',
    aud: ['kid-test'],
  })).toString('base64url')
  return `${header}.${payload}.fake-signature`
}

function writeTokenFile(dir, hostname, kid, token, mtimeSec) {
  const file = path.join(dir, `${hostname}-${kid}-token`)
  fs.writeFileSync(file, token)
  if (mtimeSec !== undefined) fs.utimesSync(file, mtimeSec, mtimeSec)
  return file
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

async function waitForFile(file, needle, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const text = fs.readFileSync(file, 'utf8')
      if (text.includes(needle)) return text
    } catch {
      // File may not exist yet.
    }
    await sleep(25)
  }
  return ''
}

async function emitLoginUrl(child, spawnInfo, url) {
  const deadline = Date.now() + 2000
  while (spawnInfo.calls.length === 0 && Date.now() < deadline) await sleep(2)
  await sleep(2)
  child.stderr.emit('data', `Opening browser: ${url}/cdn-cgi/access/cli?token=abc\n`)
}

function makeFakeCloudflared(dir) {
  const script = path.join(dir, 'fake-cloudflared.sh')
  const logFile = path.join(dir, 'fake-cloudflared.log')
  const quotedLog = logFile.replace(/'/g, "'\\''")
  fs.writeFileSync(script, '#!/bin/sh\nprintf "%s\\n" "$*" >> \'' + quotedLog + '\'\nprintf "Opening browser: %s/cdn-cgi/access/cli?token=abc\\n" "$3" >&2\nsleep 0.3\nexit 0\n', { mode: 0o755 })
  try {
    fs.chmodSync(script, 0o755)
  } catch {
    // Best effort on POSIX.
  }
  return { script, logFile }
}

function installFakeSigninBrowser(t, dir) {
  const bin = path.join(dir, 'bin')
  const home = path.join(dir, 'home')
  fs.mkdirSync(bin, { recursive: true })
  fs.mkdirSync(home, { recursive: true })
  const logFile = path.join(dir, 'fake-browser.log')
  const quotedLog = logFile.replace(/'/g, "'\\''")
  const script = path.join(bin, 'google-chrome')
  fs.writeFileSync(script, '#!/bin/sh\nprintf "%s\\n" "$*" >> \'' + quotedLog + '\'\nexit 0\n', { mode: 0o755 })
  try {
    fs.chmodSync(script, 0o755)
  } catch {
    // Best effort on POSIX.
  }
  const previous = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    USERPROFILE: process.env.USERPROFILE,
  }
  process.env.PATH = bin + (previous.PATH ? path.delimiter + previous.PATH : '')
  process.env.HOME = home
  process.env.USERPROFILE = home
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })
  return { bin, home, script, logFile }
}

function makeContext({
  providers = {},
  logger = makeLogger(),
  withService = false,
  withRoutes = false,
  agents,
  userQuestions,
} = {}) {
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
    logger,
    ...(agents === undefined ? {} : { agents }),
    ...(userQuestions === undefined ? {} : { userQuestions }),
    get: (name) => {
      if (name === 'agents') return agents
      if (name === 'userQuestions') return userQuestions
      return undefined
    },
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
  return { ctx, store, handlers, routes, provided, logger }
}

function makeAdapter(streamSimpleImpl) {
  const snapshot = {
    models: {
      streamSimple: async (model, context, options) => streamSimpleImpl(model, context, options),
    },
  }
  const adapter = {
    current: () => snapshot,
    stream: () => { throw new Error('not used in tests') },
    providerInfo: (provider) => ({ id: provider, name: provider }),
  }
  return { adapter, snapshot }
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

// -- challenge detection --
test('detectCloudflareAccessChallenge: manual 302 with Location + www-authenticate', () => {
  const location = 'https://tight-rice-31a0.cloudflareaccess.com/cdn-cgi/access/login/inference.ethanantonio.com?kid=abc&redirect_url=%2Fv1%2Fmodels'
  const wwwAuth = 'Cloudflare-Access resource_metadata="https://inference.ethanantonio.com/.well-known/cloudflare-access-protected-resource/v1/models"'
  const response = {
    status: 302,
    url: 'https://inference.ethanantonio.com/v1/models',
    headers: new Headers({ location, 'www-authenticate': wwwAuth }),
  }
  const challenge = detectCloudflareAccessChallenge(response)
  assert.equal(challenge.kind, 'redirect')
  assert.equal(challenge.location, location)
  assert.equal(challenge.wwwAuth, wwwAuth)
  assert.equal(challenge.hostname, 'inference.ethanantonio.com')
})

test('detectCloudflareAccessChallenge: followed redirect ends at cloudflareaccess.com HTML', () => {
  const finalUrl = 'https://tight-rice-31a0.cloudflareaccess.com/cdn-cgi/access/login/inference.ethanantonio.com?kid=abc&redirect_url=%2Fv1%2Fmodels'
  const response = {
    status: 200,
    url: finalUrl,
    headers: new Headers({ 'content-type': 'text/html; charset=UTF-8' }),
  }
  const challenge = detectCloudflareAccessChallenge(response)
  assert.equal(challenge.kind, 'final-url')
  assert.equal(challenge.url, finalUrl)
  assert.equal(challenge.hostname, 'inference.ethanantonio.com')
})

test('detectCloudflareAccessChallenge: plain responses never match', () => {
  assert.equal(detectCloudflareAccessChallenge({
    status: 200,
    url: 'http://127.0.0.1:8000/v1/models',
    headers: new Headers({ 'content-type': 'application/json' }),
  }), undefined)
  assert.equal(detectCloudflareAccessChallenge({
    status: 401,
    url: 'https://plain.example.test/v1/models',
    headers: { 'WWW-Authenticate': 'Bearer realm="example"' },
  }), undefined)
  assert.equal(detectCloudflareAccessChallenge({ headers: {} }), undefined)
  assert.equal(detectCloudflareAccessChallenge(undefined), undefined)
})

test('detectCloudflareAccessChallenge: plain headers object is case-insensitive and www-authenticate-only works', () => {
  const challenge = detectCloudflareAccessChallenge({
    headers: {
      'WWW-Authenticate': 'Cloudflare-Access resource_metadata="https://protected.example.test/.well-known/cloudflare-access-protected-resource/v1/models"',
    },
    url: '',
  })
  assert.equal(challenge.kind, 'www-authenticate')
  assert.equal(challenge.hostname, 'protected.example.test')

  const redirect = detectCloudflareAccessChallenge({
    headers: {
      Location: 'https://team.cloudflareaccess.com/cdn-cgi/access/login/upper.example.test?kid=1',
    },
  })
  assert.equal(redirect.kind, 'redirect')
  assert.equal(redirect.hostname, 'upper.example.test')
})

// -- baseURL derivation --
test('ztnaFromBaseURL derives hostname, loginUrl, tokenGlob name-agnostically', () => {
  assert.deepEqual(ztnaFromBaseURL('https://inference.ethanantonio.com/v1'), {
    hostname: 'inference.ethanantonio.com',
    loginUrl: 'https://inference.ethanantonio.com',
    tokenGlob: '~/.cloudflared/inference.ethanantonio.com-*-token',
  })
  assert.deepEqual(ztnaFromBaseURL('https://API.Example.TEST:8443/openai/v1'), {
    hostname: 'api.example.test',
    loginUrl: 'https://api.example.test',
    tokenGlob: '~/.cloudflared/api.example.test-*-token',
  })
  assert.equal(ztnaFromBaseURL(''), undefined)
  assert.equal(ztnaFromBaseURL('not a url'), undefined)
  assert.equal(ztnaFromBaseURL('ftp://example.test/v1'), undefined)
})

// -- cookie read/validation --
test('cookieForHostname: valid token returns cookie, expired/within-30s/missing/invalid reject safely', (t) => {
  const dir = tempDir(t)
  const host = 'ztna.example.test'
  const glob = path.join(dir, `${host}-*-token`)
  const now = Math.floor(Date.now() / 1000)

  const validToken = makeJwt(now + 3600)
  writeTokenFile(dir, host, 'kid-valid', validToken)
  const cookie = cookieForHostname(host, 'CF_Authorization', glob)
  assert.equal(cookie, `CF_Authorization=${validToken}`)
  assert.ok(!cookie.includes(' '))

  const expiredToken = makeJwt(now - 60)
  const expiredDir = tempDir(t)
  const expiredGlob = path.join(expiredDir, `${host}-*-token`)
  writeTokenFile(expiredDir, host, 'kid-expired', expiredToken)
  assert.throws(
    () => cookieForHostname(host, 'CF_Authorization', expiredGlob),
    (error) => {
      assert.match(error.message, /ztna\.example\.test/)
      assert.match(error.message, /sign in from Model Extensions/)
      assert.equal(error.message.includes(expiredToken), false)
      return true
    },
  )

  const nearExpiryDir = tempDir(t)
  const nearGlob = path.join(nearExpiryDir, `${host}-*-token`)
  writeTokenFile(nearExpiryDir, host, 'kid-near', makeJwt(now + 20))
  assert.throws(() => cookieForHostname(host, 'CF_Authorization', nearGlob), /expired or has no expiry/)

  const missingDir = tempDir(t)
  const missingGlob = path.join(missingDir, `${host}-*-token`)
  assert.throws(
    () => cookieForHostname(host, 'CF_Authorization', missingGlob),
    (error) => {
      assert.match(error.message, /No Cloudflare Access token for ztna\.example\.test/)
      assert.match(error.message, /sign in from Model Extensions/)
      return true
    },
  )

  const badDir = tempDir(t)
  const badGlob = path.join(badDir, `${host}-*-token`)
  writeTokenFile(badDir, host, 'kid-bad', 'not-a-jwt')
  assert.throws(() => cookieForHostname(host, 'CF_Authorization', badGlob), /not a valid JWT/)
})

test('cookieForHostname picks the newest matching token file and accepts a JSON token wrapper', (t) => {
  const dir = tempDir(t)
  const host = 'newest.example.test'
  const glob = path.join(dir, `${host}-*-token`)
  const now = Math.floor(Date.now() / 1000)
  const older = makeJwt(now + 3600)
  const newer = makeJwt(now + 7200)
  writeTokenFile(dir, host, 'kid-old', older, now - 100)
  writeTokenFile(dir, host, 'kid-new', JSON.stringify({ token: newer }), now)
  assert.equal(cookieForHostname(host, 'CF_Authorization', glob), `CF_Authorization=${newer}`)
  assert.equal(cookieForHostname(host, 'Custom_Cookie', glob), `Custom_Cookie=${newer}`)
})

// -- asset mapping / hash verification --
test('cloudflaredAssetFor maps every pinned platform/arch and refuses unknown combos', () => {
  const expected = {
    'darwin/arm64': ['cloudflared-darwin-arm64.tgz', 'tgz'],
    'darwin/x64': ['cloudflared-darwin-amd64.tgz', 'tgz'],
    'linux/x64': ['cloudflared-linux-amd64', undefined],
    'linux/arm64': ['cloudflared-linux-arm64', undefined],
    'linux/arm': ['cloudflared-linux-arm', undefined],
    'linux/ia32': ['cloudflared-linux-386', undefined],
    'win32/x64': ['cloudflared-windows-amd64.exe', undefined],
    'win32/ia32': ['cloudflared-windows-386.exe', undefined],
  }
  for (const [key, [asset, archive]] of Object.entries(expected)) {
    const [platform, arch] = key.split('/')
    const spec = cloudflaredAssetFor(platform, arch)
    assert.equal(spec.asset, asset)
    assert.equal(spec.archive, archive)
    assert.equal(spec.url, `${CLOUDFLARED_DOWNLOAD_BASE}/${CLOUDFLARED_VERSION}/${asset}`)
    assert.match(spec.sha256, /^[0-9a-f]{64}$/)
    assert.equal(CLOUDFLARED_ASSETS[key].asset, asset)
  }
  assert.equal(CLOUDFLARED_VERSION, '2026.12.2')
  assert.equal(cloudflaredAssetFor('darwin', 'ia32'), undefined)
  assert.equal(cloudflaredAssetFor('freebsd', 'x64'), undefined)
})

test('SHA-256 verification uses a known tiny hash and aborts downloads on mismatch', async (t) => {
  const helloHash = '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824'
  assert.equal(sha256Hex(Buffer.from('hello')), helloHash)
  assert.equal(verifySha256(Buffer.from('hello'), helloHash, 'tiny'), helloHash)
  assert.throws(() => verifySha256(Buffer.from('hello'), '0'.repeat(64), 'tiny'), /SHA-256 mismatch for tiny/)

  const dir = tempDir(t)
  const cacheDir = path.join(dir, 'cache')
  const calls = []
  const fakeFetch = async (url, init) => {
    calls.push({ url, init })
    return {
      ok: true,
      status: 200,
      async arrayBuffer() {
        return Buffer.from('not the pinned cloudflared asset').buffer.slice(0)
      },
    }
  }
  await assert.rejects(
    () => downloadCloudflared({ platform: 'linux', arch: 'x64', cacheDir, fetch: fakeFetch }),
    /SHA-256 mismatch for cloudflared-linux-amd64/,
  )
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, `${CLOUDFLARED_DOWNLOAD_BASE}/${CLOUDFLARED_VERSION}/cloudflared-linux-amd64`)
  assert.equal(calls[0].init.redirect, 'follow')
  assert.equal(fs.existsSync(path.join(cacheDir, 'cloudflared')), false)
})

test('darwin tgz extraction returns the cloudflared binary from a tiny in-memory archive', () => {
  function tarEntry(name, data) {
    const bytes = Buffer.from(data)
    const header = Buffer.alloc(512)
    header.write(name, 0, 100, 'utf8')
    header.write('0000755\0', 100, 8, 'utf8')
    header.write('0000000\0', 108, 8, 'utf8')
    header.write('0000000\0', 116, 8, 'utf8')
    header.write(bytes.length.toString(8).padStart(11, '0') + '\0', 124, 12, 'utf8')
    header.write('0', 156, 1, 'utf8')
    const pad = (512 - (bytes.length % 512)) % 512
    return Buffer.concat([header, bytes, Buffer.alloc(pad)])
  }
  const tgz = zlib.gzipSync(Buffer.concat([
    tarEntry('cloudflared/README.md', 'docs'),
    tarEntry('cloudflared', 'fake-binary-bytes'),
    Buffer.alloc(1024),
  ]))
  assert.equal(extractCloudflaredFromTgz(tgz).toString('utf8'), 'fake-binary-bytes')
})

// -- cross-platform resolution --
test('findCloudflared is platform-aware and accepts injected existsSync/probe', () => {
  const seenPlatforms = []
  // expandHome uses path.join, so on Windows hosts the ~/.local candidate uses
  // backslashes while literal POSIX candidates stay as written. Build the
  // expectations the same way for the test to be portable without changing
  // the plugin.
  const darwinPath = '/opt/homebrew/bin/cloudflared'
  const linuxLocal = path.join('/home/tester/.local/bin/cloudflared')
  const explicitPath = '/custom/bin/cloudflared'
  const probePath = '/path/from/probe/cloudflared'
  const darwin = findCloudflared({
    platform: 'darwin',
    env: { HOME: '/Users/tester' },
    existsSync: (candidate) => candidate === darwinPath,
    probe: () => { throw new Error('probe should not run') },
  })
  assert.equal(darwin, darwinPath)

  const linux = findCloudflared({
    platform: 'linux',
    env: { HOME: '/home/tester' },
    existsSync: (candidate) => candidate === linuxLocal,
    probe: () => undefined,
  })
  assert.equal(linux, linuxLocal)

  const winLocal = findCloudflared({
    platform: 'win32',
    env: { USERPROFILE: 'C:\\Users\\tester' },
    existsSync: (candidate) => candidate === path.join('C:\\Users\\tester', '.local', 'bin', 'cloudflared.exe'),
    probe: () => undefined,
  })
  assert.equal(winLocal, path.join('C:\\Users\\tester', '.local', 'bin', 'cloudflared.exe'))

  const winAppData = findCloudflared({
    platform: 'win32',
    env: { USERPROFILE: 'C:\\Users\\tester', LOCALAPPDATA: 'C:\\Users\\tester\\AppData\\Local' },
    existsSync: (candidate) => candidate === path.join('C:\\Users\\tester\\AppData\\Local', 'Programs', 'dsh-cf-ztna-helper', 'cloudflared.exe'),
    probe: () => undefined,
  })
  assert.equal(winAppData, path.join('C:\\Users\\tester\\AppData\\Local', 'Programs', 'dsh-cf-ztna-helper', 'cloudflared.exe'))

  const winProgramFiles = path.join('C:\\Program Files', 'Cloudflare', 'Cloudflared', 'cloudflared.exe')
  const winProgram = findCloudflared({
    platform: 'win32',
    env: { USERPROFILE: 'C:\\Users\\tester', ProgramFiles: 'C:\\Program Files' },
    existsSync: (candidate) => candidate === winProgramFiles,
    probe: () => undefined,
  })
  assert.equal(winProgram, winProgramFiles)

  const explicit = findCloudflared({
    cloudflaredPath: '/custom/bin/cloudflared',
    platform: 'linux',
    existsSync: (candidate) => candidate === explicitPath,
    probe: () => undefined,
  })
  assert.equal(explicit, explicitPath)

  const viaProbe = findCloudflared({
    platform: 'linux',
    env: { HOME: '/home/tester' },
    existsSync: (candidate) => candidate === probePath,
    probe: (platform) => {
      seenPlatforms.push(platform)
      return '/path/from/probe/cloudflared\n'
    },
  })
  assert.equal(viaProbe, probePath)
  assert.deepEqual(seenPlatforms, ['linux'])
})

test('resolveCloudflaredInfo distinguishes an installed binary from the verified cache', async (t) => {
  const installed = await resolveCloudflaredInfo({
    cloudflaredPath: '/fake/cloudflared',
    platform: 'linux',
    existsSync: (candidate) => candidate === '/fake/cloudflared',
    probe: () => undefined,
    autoDownload: false,
  })
  assert.deepEqual(installed, { path: '/fake/cloudflared', source: 'installed' })

  const dir = tempDir(t)
  const cacheDir = path.join(dir, 'cache')
  const asset = cloudflaredAssetFor('linux', 'x64')
  fs.mkdirSync(cacheDir, { recursive: true })
  fs.writeFileSync(path.join(cacheDir, 'cloudflared'), 'fake-cached-binary')
  fs.writeFileSync(path.join(cacheDir, '.verified'), `${asset.sha256}\n`)
  const downloaded = await resolveCloudflaredInfo({
    platform: 'linux',
    arch: 'x64',
    cacheDir,
    existsSync: () => false,
    probe: () => undefined,
  })
  assert.deepEqual(downloaded, { path: path.join(cacheDir, 'cloudflared'), source: 'downloaded' })
})

test('loginEnvironment repairs an invalid BROWSER and leaves valid or empty values alone', (t) => {
  const fakeSpawnSync = (command, args) => {
    const candidate = args[args.length - 1]
    if (candidate === 'brave') return { status: 0, stdout: '/usr/sbin/brave\n' }
    return { status: 1, stdout: '' }
  }
  const repaired = loginEnvironment({
    env: { BROWSER: 'cachy-browser' },
    platform: 'linux',
    spawnSync: fakeSpawnSync,
  })
  assert.equal(repaired.env.BROWSER, '/usr/sbin/brave')
  assert.equal(repaired.env.XDG_CURRENT_DESKTOP, 'X-Generic')
  assert.match(repaired.note, /BROWSER "cachy-browser" is not executable/)

  const valid = loginEnvironment({
    env: { BROWSER: 'firefox' },
    platform: 'linux',
    spawnSync: (command, args) => args[args.length - 1] === 'firefox'
      ? { status: 0, stdout: '/usr/bin/firefox\n' }
      : { status: 1, stdout: '' },
  })
  assert.equal(valid.env.BROWSER, 'firefox')
  assert.equal(valid.note, undefined)

  const empty = loginEnvironment({
    env: {},
    platform: 'linux',
    spawnSync: fakeSpawnSync,
  })
  assert.equal(empty.env.BROWSER, undefined)
  assert.equal(empty.note, undefined)

  const mac = loginEnvironment({
    env: { BROWSER: 'cachy-browser' },
    platform: 'darwin',
    spawnSync: () => { throw new Error('should not probe on macOS') },
  })
  assert.equal(mac.env.BROWSER, 'cachy-browser')

  // A BROWSER path that exists but is not executable must also be repaired.
  // Windows has no POSIX executable-bit semantics (accessSync(X_OK) succeeds
  // for any readable file), so this assertion is Linux/macOS-only.
  if (process.platform === 'win32') return
  const nonExecutable = path.join(tempDir(t), 'not-a-browser')
  fs.writeFileSync(nonExecutable, '#!/bin/sh\nexit 0\n', { mode: 0o644 })
  const badPath = loginEnvironment({
    env: { BROWSER: nonExecutable },
    platform: 'linux',
    spawnSync: fakeSpawnSync,
  })
  assert.equal(badPath.env.BROWSER, '/usr/sbin/brave')
  assert.equal(badPath.env.XDG_CURRENT_DESKTOP, 'X-Generic')
  assert.match(badPath.note, new RegExp(`BROWSER "${nonExecutable.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}" is not executable`))
})

test('manualLoginCommand uses the resolved binary path', () => {
  assert.equal(
    manualLoginCommand('/home/tester/.dsh/cache/cloudflared/2026.12.2/cloudflared', 'https://host.example.test', { env: {}, platform: 'linux' }),
    '/home/tester/.dsh/cache/cloudflared/2026.12.2/cloudflared access login https://host.example.test',
  )
  assert.equal(
    manualLoginCommand('cloudflared', 'https://host.example.test', { env: {}, platform: 'linux' }),
    'cloudflared access login https://host.example.test',
  )
  // Invalid BROWSER on Linux is carried into the manual fallback command.
  assert.equal(
    manualLoginCommand('/home/tester/cloudflared', 'https://host.example.test', {
      env: { BROWSER: 'cachy-browser' },
      platform: 'linux',
      spawnSync: (command, args) => args[args.length - 1] === 'brave'
        ? { status: 0, stdout: '/usr/sbin/brave\n' }
        : { status: 1, stdout: '' },
    }),
    'BROWSER=/usr/sbin/brave /home/tester/cloudflared access login https://host.example.test',
  )
})

test('cloudflaredServiceStatus is guarded off-macOS and parses launchctl output on macOS', () => {
  let spawned = 0
  const linux = cloudflaredServiceStatus({
    platform: 'linux',
    spawnSync: () => {
      spawned += 1
      return { status: 0, stdout: 'state = running' }
    },
  })
  assert.equal(spawned, 0)
  assert.equal(linux.running, false)
  assert.match(linux.detail, /macOS-only/)

  const running = cloudflaredServiceStatus({
    platform: 'darwin',
    existsSync: () => true,
    getuid: () => 501,
    spawnSync: (command, args) => {
      assert.equal(command, '/bin/launchctl')
      assert.deepEqual(args, ['print', 'gui/501/com.cloudflare.cloudflared'])
      return { status: 0, stdout: 'state = running\n' }
    },
  })
  assert.equal(running.running, true)

  const stopped = cloudflaredServiceStatus({
    platform: 'darwin',
    existsSync: () => false,
    getuid: () => 501,
    spawnSync: () => ({ status: 1, stderr: 'Could not find service\n', stdout: '' }),
  })
  assert.equal(stopped.running, false)
  assert.match(stopped.detail, /Could not find service/)
})

// -- login lock / idempotency --
test('ensureCloudflareLogin: starts once per hostname, logs login URL, resolves completion on exit', async (t) => {
  const dir = tempDir(t)
  const host = 'login.example.test'
  const loginUrl = `https://${host}`
  const firstChild = fakeChild()
  const secondChild = fakeChild()
  const fake = makeFakeSpawn([firstChild, secondChild])
  const firstBrowser = fakeChild()
  const secondBrowser = fakeChild()
  const browserFake = makeFakeSpawn([firstBrowser, secondBrowser])
  const logger = makeLogger()
  const killProcess = () => {
    const error = new Error('gone')
    error.code = 'ESRCH'
    throw error
  }
  const common = {
    hostname: host,
    loginUrl,
    cloudflaredPath: '/fake/cloudflared',
    spawn: fake.spawn,
    browserSpawn: browserFake.spawn,
    browser: { id: 'chrome', name: 'Google Chrome', path: '/fake/chrome', kind: 'chromium' },
    killProcess,
    closeTimeoutMs: 5,
    homeDir: dir,
    existsSync: () => true,
    autoDownload: false,
    logger,
  }

  const firstPromise = ensureCloudflareLogin(common)
  await emitLoginUrl(firstChild, fake, 'https://login.example.test')
  const first = await firstPromise
  assert.equal(first.ok, true)
  assert.equal(first.code, 'login-started')
  assert.equal(first.browserId, 'chrome')
  assert.equal(first.browserName, 'Google Chrome')
  assert.match(first.message, /isolated Google Chrome sign-in window/)
  assert.doesNotMatch(first.message, /access login/)
  assert.equal(fake.calls.length, 1)
  assert.deepEqual(fake.calls[0].args, ['access', 'login', loginUrl])
  assert.equal(fake.calls[0].options.detached, true)
  assert.equal(firstChild.unrefCalled, true)
  assert.equal(browserFake.calls.length, 1)
  assert.equal(browserFake.calls[0].command, '/fake/chrome')
  assert.match(browserFake.calls[0].args[0], /^--user-data-dir=/)
  assert.equal(browserFake.calls[0].args[browserFake.calls[0].args.length - 1], 'https://login.example.test/cdn-cgi/access/cli?token=abc')
  assert.equal(firstBrowser.unrefCalled, true)
  assert.ok(logger.infoMessages.some((message) => message.includes('Cloudflare login URL: https://login.example.test/cdn-cgi/access/cli?token=abc')))

  const second = await ensureCloudflareLogin(common)
  assert.equal(second.ok, true)
  assert.equal(second.code, 'login-already-running')
  assert.match(second.message, /isolated Google Chrome sign-in window/)
  assert.equal(fake.calls.length, 1)

  firstChild.emit('exit', 0, null)
  const completed = await first.completion
  assert.equal(completed.ok, true)
  assert.equal(completed.code, 'logged-in')

  // Lock cleared: the next call starts a fresh sign-in.
  const thirdPromise = ensureCloudflareLogin(common)
  await emitLoginUrl(secondChild, fake, 'https://login.example.test')
  const third = await thirdPromise
  assert.equal(third.code, 'login-started')
  assert.equal(fake.calls.length, 2)
  assert.equal(browserFake.calls.length, 2)
  secondChild.emit('exit', 1, null)
  const failed = await third.completion
  assert.equal(failed.ok, false)
  assert.equal(failed.code, 'login-failed')
  assert.equal(failed.message.includes(host), true)
})

test('ensureCloudflareLogin: no-browser, no-cloudflared, URL timeout, browser failure, spawn error, and timeout codes', async (t) => {
  const dir = tempDir(t)
  const browser = { id: 'chrome', name: 'Google Chrome', path: '/fake/chrome', kind: 'chromium' }
  const browserSpawn = makeFakeSpawn([fakeChild(), fakeChild()])
  const killProcess = () => {
    const error = new Error('gone')
    error.code = 'ESRCH'
    throw error
  }
  const base = {
    browser,
    browserSpawn: browserSpawn.spawn,
    killProcess,
    closeTimeoutMs: 5,
    homeDir: dir,
    autoDownload: false,
  }

  const noBrowserSpawn = makeFakeSpawn([fakeChild()])
  const noBrowser = await ensureCloudflareLogin({
    hostname: 'nobrowser.example.test',
    loginUrl: 'https://nobrowser.example.test',
    spawn: noBrowserSpawn.spawn,
    existsSync: () => false,
    env: {},
    platform: 'linux',
    autoDownload: false,
  })
  assert.equal(noBrowser.ok, false)
  assert.equal(noBrowser.code, 'no-isolated-browser')
  assert.equal(noBrowserSpawn.calls.length, 0)
  assert.match(noBrowser.message, /does not fall back to the default browser/)

  const noSpawn = makeFakeSpawn([fakeChild()])
  const missing = await ensureCloudflareLogin({
    hostname: 'nocf.example.test',
    loginUrl: 'https://nocf.example.test',
    spawn: noSpawn.spawn,
    ...base,
    existsSync: () => false,
    probe: () => undefined,
    platform: 'linux',
  })
  assert.equal(missing.ok, false)
  assert.equal(missing.code, 'no-cloudflared')
  assert.equal(noSpawn.calls.length, 0)

  const throwSpawn = makeFakeSpawn([fakeChild()], { throwError: new Error('spawn boom') })
  const spawnError = await ensureCloudflareLogin({
    hostname: 'spawnerr.example.test',
    loginUrl: 'https://spawnerr.example.test',
    spawn: throwSpawn.spawn,
    ...base,
    existsSync: () => true,
  })
  assert.equal(spawnError.ok, false)
  assert.equal(spawnError.code, 'spawn-error')
  assert.match(spawnError.message, /spawn boom/)

  const urlTimeoutChild = fakeChild()
  const urlTimeoutSpawn = makeFakeSpawn([urlTimeoutChild])
  const urlTimeout = await ensureCloudflareLogin({
    hostname: 'url-timeout.example.test',
    loginUrl: 'https://url-timeout.example.test',
    spawn: urlTimeoutSpawn.spawn,
    ...base,
    existsSync: () => true,
    urlTimeoutMs: 20,
  })
  assert.equal(urlTimeout.ok, false)
  assert.equal(urlTimeout.code, 'login-url-timeout')
  assert.equal(urlTimeoutChild.killCalls.length, 1)
  assert.equal(browserSpawn.calls.length, 0)

  const browserFailureChild = fakeChild()
  const browserFailureSpawn = makeFakeSpawn([browserFailureChild])
  const browserFailureBrowserSpawn = makeFakeSpawn([fakeChild()], { throwError: new Error('browser boom') })
  const browserFailurePromise = ensureCloudflareLogin({
    hostname: 'browser-failure.example.test',
    loginUrl: 'https://browser-failure.example.test',
    spawn: browserFailureSpawn.spawn,
    ...base,
    browserSpawn: browserFailureBrowserSpawn.spawn,
    existsSync: () => true,
  })
  await emitLoginUrl(browserFailureChild, browserFailureSpawn, 'https://browser-failure.example.test')
  const browserFailure = await browserFailurePromise
  assert.equal(browserFailure.ok, false)
  assert.equal(browserFailure.code, 'browser-launch-error')
  assert.match(browserFailure.message, /browser boom/)
  assert.equal(browserFailureChild.killCalls.length, 1)

  const timeoutChild = fakeChild()
  const timeoutSpawn = makeFakeSpawn([timeoutChild])
  const timeoutPromise = ensureCloudflareLogin({
    hostname: 'timeout.example.test',
    loginUrl: 'https://timeout.example.test',
    spawn: timeoutSpawn.spawn,
    ...base,
    existsSync: () => true,
    timeoutMs: 20,
  })
  await emitLoginUrl(timeoutChild, timeoutSpawn, 'https://timeout.example.test')
  const timeout = await timeoutPromise
  assert.equal(timeout.code, 'login-started')
  const keepAlive = setTimeout(() => {}, 100)
  const timedOut = await timeout.completion
  clearTimeout(keepAlive)
  assert.equal(timedOut.ok, false)
  assert.equal(timedOut.code, 'timeout')
  assert.equal(timeoutChild.killCalls.length, 1)

  const errorChild = fakeChild()
  const errorSpawn = makeFakeSpawn([errorChild])
  const errorPromise = ensureCloudflareLogin({
    hostname: 'error-event.example.test',
    loginUrl: 'https://error-event.example.test',
    spawn: errorSpawn.spawn,
    ...base,
    existsSync: () => true,
  })
  await emitLoginUrl(errorChild, errorSpawn, 'https://error-event.example.test')
  const errored = await errorPromise
  assert.equal(errored.code, 'login-started')
  errorChild.emit('error', new Error('ENOENT'))
  const spawnEventError = await errored.completion
  assert.equal(spawnEventError.ok, false)
  assert.equal(spawnEventError.code, 'spawn-error')
})

test('ensureCloudflareLogin suppresses cloudflared browser launch and opens the isolated profile', async (t) => {
  const dir = tempDir(t)
  const host = 'browser-login.example.test'
  const child = fakeChild()
  const fake = makeFakeSpawn([child])
  const browserChild = fakeChild()
  const browserFake = makeFakeSpawn([browserChild])
  const logger = makeLogger()
  const loginPromise = ensureCloudflareLogin({
    hostname: host,
    loginUrl: `https://${host}`,
    cloudflaredPath: '/fake/cloudflared',
    spawn: fake.spawn,
    browserSpawn: browserFake.spawn,
    browser: { id: 'chrome', name: 'Google Chrome', path: '/fake/chrome', kind: 'chromium' },
    killProcess: () => {
      const error = new Error('gone')
      error.code = 'ESRCH'
      throw error
    },
    closeTimeoutMs: 5,
    homeDir: dir,
    existsSync: () => true,
    autoDownload: false,
    env: { BROWSER: 'cachy-browser', PATH: '/usr/bin:/bin', Path: '/alt', XDG_CURRENT_DESKTOP: 'GNOME' },
    platform: 'linux',
    logger,
  })
  await emitLoginUrl(child, fake, `https://${host}`)
  const result = await loginPromise
  assert.equal(result.code, 'login-started')
  assert.equal(result.binary, '/fake/cloudflared')
  assert.equal(result.binarySource, 'installed')
  assert.equal(result.browserName, 'Google Chrome')
  assert.match(result.message, /isolated Google Chrome sign-in window/)
  assert.equal(result.browserNote, undefined)
  const loginPath = path.join(dir, '.dsh', 'cache', 'dsh-cf-ztna-helper', 'login-path')
  assert.equal(fake.calls[0].options.env.PATH, loginPath)
  assert.equal(fake.calls[0].options.env.Path, undefined)
  assert.equal(fake.calls[0].options.env.BROWSER, 'cachy-browser')
  assert.equal(fake.calls[0].options.env.XDG_CURRENT_DESKTOP, 'GNOME')
  assert.equal(fake.calls[0].options.cwd, loginPath)
  assert.equal(browserFake.calls.length, 1)
  assert.equal(browserFake.calls[0].command, '/fake/chrome')
  const profileDir = browserFake.calls[0].args[0].replace('--user-data-dir=', '')
  assert.ok(profileDir.startsWith(path.join(dir, '.dsh', 'cache', 'dsh-cf-ztna-helper', 'signin-browser', 'chrome')))
  assert.equal(browserFake.calls[0].args[browserFake.calls[0].args.length - 1], `https://${host}/cdn-cgi/access/cli?token=abc`)
  assert.equal(logger.warnMessages.some((message) => message.includes('BROWSER "cachy-browser"')), false)
  child.emit('exit', 0, null)
})

test('ensureCloudflareLogin reports the downloaded binary path when cloudflared is not installed', async (t) => {
  const dir = tempDir(t)
  const cacheDir = path.join(dir, 'cache')
  const host = 'download-login.example.test'
  const asset = cloudflaredAssetFor('linux', 'x64')
  fs.mkdirSync(cacheDir, { recursive: true })
  fs.writeFileSync(path.join(cacheDir, 'cloudflared'), 'fake-cached-binary')
  fs.writeFileSync(path.join(cacheDir, '.verified'), `${asset.sha256}\n`)
  const child = fakeChild()
  const fake = makeFakeSpawn([child])
  const browserChild = fakeChild()
  const browserFake = makeFakeSpawn([browserChild])
  const loginPromise = ensureCloudflareLogin({
    hostname: host,
    loginUrl: `https://${host}`,
    spawn: fake.spawn,
    browserSpawn: browserFake.spawn,
    browser: { id: 'chrome', name: 'Google Chrome', path: '/fake/chrome', kind: 'chromium' },
    killProcess: () => {
      const error = new Error('gone')
      error.code = 'ESRCH'
      throw error
    },
    closeTimeoutMs: 5,
    homeDir: dir,
    existsSync: () => false,
    probe: () => undefined,
    platform: 'linux',
    arch: 'x64',
    cacheDir,
    env: { BROWSER: '' },
    logger: makeLogger(),
  })
  await emitLoginUrl(child, fake, `https://${host}`)
  const result = await loginPromise
  assert.equal(result.code, 'login-started')
  assert.equal(result.binarySource, 'downloaded')
  assert.equal(result.binary, path.join(cacheDir, 'cloudflared'))
  assert.match(result.message, /cloudflared was not found on PATH/)
  assert.ok(result.message.includes(path.join(cacheDir, 'cloudflared')))
  assert.equal(result.browserName, 'Google Chrome')
  assert.equal(fake.calls[0].options.env.BROWSER, '')
  assert.equal(browserFake.calls.length, 1)
  child.emit('exit', 0, null)
})

test('cachedCloudflaredPath returns a verified cache binary and rejects a bad marker', (t) => {
  const dir = tempDir(t)
  const asset = cloudflaredAssetFor('linux', 'x64')
  const good = path.join(dir, 'good')
  fs.mkdirSync(good)
  fs.writeFileSync(path.join(good, 'cloudflared'), 'fake-cached-binary')
  fs.writeFileSync(path.join(good, '.verified'), `${asset.sha256}\n`)
  assert.equal(
    cachedCloudflaredPath({ platform: 'linux', arch: 'x64', cacheDir: good }),
    path.join(good, 'cloudflared'),
  )

  const bad = path.join(dir, 'bad')
  fs.mkdirSync(bad)
  fs.writeFileSync(path.join(bad, 'cloudflared'), 'fake-cached-binary')
  fs.writeFileSync(path.join(bad, '.verified'), 'deadbeef\n')
  assert.equal(cachedCloudflaredPath({ platform: 'linux', arch: 'x64', cacheDir: bad }), undefined)
})

test('tunnel selection and check follow the configured provider and selected route dynamically', async (t) => {
  if (process.platform === 'win32') return
  const dir = tempDir(t)
  const { script } = makeFakeCloudflared(dir)
  const host = 'inference.ethanantonio.com'
  const now = Math.floor(Date.now() / 1000)
  const token = makeJwt(now + 3600)
  const originalHome = process.env.HOME
  const originalFetch = globalThis.fetch
  process.env.HOME = dir
  try {
    const cloudflaredDir = path.join(dir, '.cloudflared')
    fs.mkdirSync(cloudflaredDir, { recursive: true })
    writeTokenFile(cloudflaredDir, host, 'kid-valid', token)
    const providers = {
      magnitude: { baseURL: 'http://127.0.0.1:10100/inference/v1' },
      test: { baseURL: `https://${host}/v1/` },
    }
    const config = {
      cloudflareAccess: {
        enabled: true,
        cloudflaredPath: script,
      },
    }

    // Dynamic request-path selection: the first provider with an Access token
    // is the tunnel provider; plain providers stay untouched.
    const { ctx, handlers } = makeContext({ providers })
    apply(ctx, config)
    const handler = handlers.get('llm-pi-ai/request-headers')
    const tunnelHeaders = new Headers()
    handler({ provider: 'test', baseURL: `https://${host}/v1/` }, tunnelHeaders, () => {})
    assert.equal(tunnelHeaders.get('cookie'), `CF_Authorization=${token}`)
    assert.equal(tunnelHeaders.get('accept-encoding'), 'identity')
    const plainHeaders = new Headers()
    handler({ provider: 'magnitude', baseURL: 'http://127.0.0.1:10100/inference/v1' }, plainHeaders, () => {})
    assert.equal(plainHeaders.get('cookie'), null)

    // Selected-provider check: the UI passes the selected route and the check
    // probes that provider's tunnel endpoint, not the first tunnel provider.
    const fetched = []
    globalThis.fetch = async (url, init) => {
      const text = String(url)
      if (text.startsWith('http://127.0.0.1:2024')) return new Response('', { status: 404 })
      fetched.push({ url: text, headers: init?.headers })
      return new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }
    const selectedTest = await cloudflareTunnelCheck(config, { providers }, 'test')
    assert.equal(selectedTest.summary, 'ready')
    assert.equal(selectedTest.settings.provider, 'test')
    assert.equal(selectedTest.settings.baseURL, `https://${host}/v1/`)
    assert.equal(selectedTest.settings.tunnelEndpoint, `https://${host}/v1/models`)
    assert.equal(fetched[0].url, `https://${host}/v1/models`)
    assert.equal(fetched[0].headers.cookie, `CF_Authorization=${token}`)
    assert.equal(fetched[0].headers['accept-encoding'], 'identity')
    assert.ok(selectedTest.checks.some((c) => c.name === 'tunnel provider' && c.status === 'ok' && c.detail.includes('test')))
    assert.ok(selectedTest.checks.some((c) => c.name === 'cloudflared binary' && c.status === 'ok'))
    assert.ok(selectedTest.checks.some((c) => c.name === 'Access token' && c.status === 'ok'))
    assert.ok(selectedTest.checks.some((c) => c.name === 'tunnel endpoint' && c.status === 'ok'))
    assert.equal(selectedTest.checks.some((c) => c.name === 'local origin'), false)

    const selectedMagnitude = await cloudflareTunnelCheck(config, { providers }, 'magnitude')
    assert.equal(selectedMagnitude.settings.provider, 'magnitude')
    assert.equal(selectedMagnitude.settings.baseURL, 'http://127.0.0.1:10100/inference/v1')
    assert.equal(selectedMagnitude.settings.tunnelEndpoint, 'http://127.0.0.1:10100/inference/v1/models')
    assert.ok(selectedMagnitude.checks.some((c) => c.name === 'Access token' && c.status === 'attention'))
    assert.equal(selectedMagnitude.summary, 'needs attention')
  } finally {
    globalThis.fetch = originalFetch
    process.env.HOME = originalHome
  }
})

test('onboarding status reports token state and probes the first ZTNA endpoint', async (t) => {
  const dir = tempDir(t)
  const host = 'onboarding.example.test'
  const config = {
    cloudflareAccess: {
      tokenGlob: path.join(dir, `${host}-*-token`),
      cookieName: 'CF_Authorization',
    },
  }
  const invalid = await cloudflareOnboardingStatus('not-a-url', config)
  assert.equal(invalid.ok, false)
  assert.equal(invalid.code, 'invalid-base-url')
  assert.match(invalid.message, /baseURL/)

  const missing = await cloudflareOnboardingStatus(`https://${host}/v1/`, config)
  assert.equal(missing.ok, true)
  assert.equal(missing.value.hostname, host)
  assert.equal(missing.value.loginUrl, `https://${host}`)
  assert.equal(missing.value.token.status, 'missing')
  assert.equal(missing.value.endpoint.status, 'skipped')
  assert.equal(missing.value.ready, false)

  const now = Math.floor(Date.now() / 1000)
  const token = makeJwt(now + 3600)
  writeTokenFile(dir, host, 'kid-valid', token)
  const originalFetch = globalThis.fetch
  let captured
  globalThis.fetch = async (url, init) => {
    captured = { url: String(url), headers: init.headers }
    return new Response(JSON.stringify({ data: [] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  }
  try {
    const ready = await cloudflareOnboardingStatus(`https://${host}/v1/`, config)
    assert.equal(ready.ok, true)
    assert.equal(ready.value.token.status, 'ok')
    assert.equal(ready.value.endpoint.status, 'ok')
    assert.equal(ready.value.ready, true)
    assert.equal(captured.url, `https://${host}/v1/models`)
    assert.equal(captured.headers.cookie, `CF_Authorization=${token}`)
    assert.equal(captured.headers['accept-encoding'], 'identity')
  } finally {
    globalThis.fetch = originalFetch
  }
})

// -- request path: cookie injection, plain untouched, missing/expired triggers login --
test('request-headers injects cookie + identity for known ZTNA, leaves plain providers untouched', (t) => {
  const dir = tempDir(t)
  const host = 'ztna-req.example.test'
  const now = Math.floor(Date.now() / 1000)
  const token = makeJwt(now + 3600)
  writeTokenFile(dir, host, 'kid-valid', token)
  const glob = path.join(dir, `${host}-*-token`)
  const config = {
    cloudflareAccess: {
      enabled: true,
      provider: 'ztna-req',
      tokenGlob: glob,
      cookieName: 'CF_Authorization',
      loginUrl: `https://${host}`,
      acceptEncoding: 'identity',
    },
  }
  const { ctx, handlers } = makeContext({ providers: { 'ztna-req': { baseURL: `https://${host}/v1` } } })
  apply(ctx, config)
  const handler = handlers.get('llm-pi-ai/request-headers')
  assert.equal(typeof handler, 'function')

  const headers = new Headers()
  let nextCalled = false
  const result = handler(
    { provider: 'ztna-req', baseURL: `https://${host}/v1` },
    headers,
    () => { nextCalled = true; return 'next-result' },
  )
  assert.equal(nextCalled, true)
  assert.equal(result, 'next-result')
  assert.equal(headers.get('cookie'), `CF_Authorization=${token}`)
  assert.equal(headers.get('accept-encoding'), 'identity')

  const plainHeaders = new Headers()
  let plainNext = false
  handler(
    { provider: 'plain-req', baseURL: 'http://127.0.0.1:8000/v1' },
    plainHeaders,
    () => { plainNext = true },
  )
  assert.equal(plainNext, true)
  assert.equal(plainHeaders.get('cookie'), null)
  assert.equal(plainHeaders.get('accept-encoding'), null)
})

test('request-headers: missing/expired token starts fake login and throws actionable error without token values', async (t) => {
  if (process.platform === 'win32') return
  const dir = tempDir(t)
  installFakeSigninBrowser(t, dir)
  const { script, logFile } = makeFakeCloudflared(dir)
  const now = Math.floor(Date.now() / 1000)

  // Missing token case.
  const missingHost = 'ztna-missing.example.test'
  const missingConfig = {
    cloudflareAccess: {
      enabled: true,
      provider: 'ztna-missing',
      tokenGlob: path.join(dir, `${missingHost}-*-token`),
      loginUrl: `https://${missingHost}`,
      cloudflaredPath: script,
    },
  }
  const missingCtx = makeContext({ providers: { 'ztna-missing': { baseURL: `https://${missingHost}/v1` } } })
  apply(missingCtx.ctx, missingConfig)
  const missingHandler = missingCtx.handlers.get('llm-pi-ai/request-headers')
  let missingError
  try {
    missingHandler({ provider: 'ztna-missing', baseURL: `https://${missingHost}/v1` }, new Headers(), () => {})
  } catch (error) {
    missingError = error
  }
  assert.ok(missingError instanceof Error)
  assert.match(missingError.message, /Cloudflare Access sign-in required/)
  assert.match(missingError.message, new RegExp(missingHost.replace(/\./g, '\\.')))
  assert.match(missingError.message, /isolated browser window/)
  assert.doesNotMatch(missingError.message, /access login/)
  assert.ok(await waitForFile(logFile, `access login https://${missingHost}`))

  // Expired token case.
  const expiredHost = 'ztna-expired.example.test'
  const expiredToken = makeJwt(now - 120)
  writeTokenFile(dir, expiredHost, 'kid-old', expiredToken)
  const expiredConfig = {
    cloudflareAccess: {
      enabled: true,
      provider: 'ztna-expired',
      tokenGlob: path.join(dir, `${expiredHost}-*-token`),
      loginUrl: `https://${expiredHost}`,
      cloudflaredPath: script,
    },
  }
  const expiredCtx = makeContext({ providers: { 'ztna-expired': { baseURL: `https://${expiredHost}/v1` } } })
  apply(expiredCtx.ctx, expiredConfig)
  const expiredHandler = expiredCtx.handlers.get('llm-pi-ai/request-headers')
  let expiredError
  try {
    expiredHandler({ provider: 'ztna-expired', baseURL: `https://${expiredHost}/v1` }, new Headers(), () => {})
  } catch (error) {
    expiredError = error
  }
  assert.ok(expiredError instanceof Error)
  assert.match(expiredError.message, /expired or has no expiry/)
  assert.equal(expiredError.message.includes(expiredToken), false)
  assert.ok(await waitForFile(logFile, `access login https://${expiredHost}`))
})

// -- fetch observability: first-time challenge learns + starts login; plain passes through --
test('fetch wrapper detects manual/follow challenges, learns the provider, starts login, and fails with actionable error', async (t) => {
  if (process.platform === 'win32') return
  const dir = tempDir(t)
  installFakeSigninBrowser(t, dir)
  const { script, logFile } = makeFakeCloudflared(dir)
  const config = {
    cloudflareAccess: {
      enabled: true,
      provider: 'ztna-obs-override',
      cloudflaredPath: script,
    },
  }

  // Manual 302 challenge.
  const manualHost = 'new-ztna.example.test'
  const manual = makeContext({ providers: {} })
  const manualAdapter = makeAdapter((model, context, options) => options.fetch('https://new-ztna.example.test/v1/models', {}))
  manual.ctx.llm.adapters.set('pi-ai', { adapter: manualAdapter.adapter })
  apply(manual.ctx, config)
  const manualSnap = manualAdapter.adapter.current()
  const manualResponse = {
    ok: false,
    status: 302,
    url: 'https://new-ztna.example.test/v1/models',
    headers: new Headers({
      location: 'https://team.cloudflareaccess.com/cdn-cgi/access/login/new-ztna.example.test?kid=abc',
      'www-authenticate': 'Cloudflare-Access resource_metadata="https://new-ztna.example.test/.well-known/cloudflare-access-protected-resource/v1/models"',
    }),
  }
  await assert.rejects(
    () => manualSnap.models.streamSimple(
      { provider: 'ztna-obs-new', baseUrl: `https://${manualHost}/v1` },
      {},
      { fetch: async () => manualResponse },
    ),
    (error) => {
      assert.match(error.message, /Cloudflare Access challenge detected for "new-ztna\.example\.test"/)
      assert.match(error.message, /isolated browser window/)
      assert.doesNotMatch(error.message, /access login/)
      return true
    },
  )
  assert.ok(await waitForFile(logFile, 'access login https://new-ztna.example.test'))

  // Learned provider now gets cookie handling on the request path (missing token -> login + error).
  const learnedHandler = manual.handlers.get('llm-pi-ai/request-headers')
  let learnedError
  try {
    learnedHandler({ provider: 'ztna-obs-new', baseURL: `https://${manualHost}/v1` }, new Headers(), () => {})
  } catch (error) {
    learnedError = error
  }
  assert.ok(learnedError instanceof Error)
  assert.match(learnedError.message, /Cloudflare Access sign-in required for "new-ztna\.example\.test"/)

  // Follow redirect mode: response.url reveals the cloudflareaccess login page.
  const followHost = 'follow-ztna.example.test'
  const follow = makeContext({ providers: {} })
  const followAdapter = makeAdapter((model, context, options) => options.fetch('https://follow-ztna.example.test/v1/models', {}))
  follow.ctx.llm.adapters.set('pi-ai', { adapter: followAdapter.adapter })
  apply(follow.ctx, config)
  const followSnap = followAdapter.adapter.current()
  const followResponse = {
    ok: true,
    status: 200,
    url: 'https://team.cloudflareaccess.com/cdn-cgi/access/login/follow-ztna.example.test?kid=abc&redirect_url=%2Fv1%2Fmodels',
    headers: new Headers({ 'content-type': 'text/html; charset=UTF-8' }),
  }
  await assert.rejects(
    () => followSnap.models.streamSimple(
      { provider: 'ztna-obs-follow', baseUrl: `https://${followHost}/v1` },
      {},
      { fetch: async () => followResponse },
    ),
    (error) => {
      assert.match(error.message, /Cloudflare Access challenge detected for "follow-ztna\.example\.test"/)
      return true
    },
  )
  assert.ok(await waitForFile(logFile, 'access login https://follow-ztna.example.test'))

  // Plain endpoint passes through untouched (no marker, no login, no throw).
  const plain = makeContext({ providers: {} })
  const plainAdapter = makeAdapter((model, context, options) => options.fetch('http://127.0.0.1:8000/v1/models', {}))
  plain.ctx.llm.adapters.set('pi-ai', { adapter: plainAdapter.adapter })
  apply(plain.ctx, config)
  const plainSnap = plainAdapter.adapter.current()
  const plainResponse = {
    ok: true,
    status: 200,
    url: 'http://127.0.0.1:8000/v1/models',
    headers: new Headers({ 'content-type': 'application/json' }),
  }
  const returned = await plainSnap.models.streamSimple(
    { provider: 'plain-obs', baseUrl: 'http://127.0.0.1:8000/v1' },
    {},
    { fetch: async () => plainResponse },
  )
  assert.equal(returned, plainResponse)
  const logText = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8') : ''
  assert.equal(logText.includes('plain-obs'), false)
})

test('fetch wrapper prompts for an auxiliary request challenge and opens directly for ordinary inference', async (t) => {
  if (process.platform === 'win32') return
  const dir = tempDir(t)
  installFakeSigninBrowser(t, dir)
  const { script, logFile } = makeFakeCloudflared(dir)
  const host = 'ztna-obs-bg.example.test'
  const config = {
    cloudflareAccess: {
      enabled: true,
      provider: 'ztna-obs-bg-override',
      cloudflaredPath: script,
    },
  }
  const made = makeContext({ providers: {} })
  const adapter = makeAdapter((model, context, options) => options.fetch(`https://${host}/v1/models`, {}))
  made.ctx.llm.adapters.set('pi-ai', { adapter: adapter.adapter })
  apply(made.ctx, config)
  const snap = adapter.adapter.current()
  const handler = made.handlers.get('llm-pi-ai/request-headers')
  const response = () => ({
    ok: false,
    status: 302,
    url: `https://${host}/v1/models`,
    headers: new Headers({
      location: `https://team.cloudflareaccess.com/cdn-cgi/access/login/${host}?kid=abc`,
    }),
  })

  handler({ provider: 'ztna-obs-bg', baseURL: `https://${host}/v1`, purpose: 'session-title' }, new Headers(), () => {})
  await assert.rejects(
    () => snap.models.streamSimple(
      { provider: 'ztna-obs-bg', baseUrl: `https://${host}/v1` },
      {},
      { fetch: async () => response() },
    ),
    (error) => {
      assert.match(error.message, /sign-in confirmation prompt/)
      return true
    },
  )
  await sleep(30)
  assert.equal(fs.existsSync(logFile), false)

  let explicitError
  try {
    handler({ provider: 'ztna-obs-bg', baseURL: `https://${host}/v1` }, new Headers(), () => {})
  } catch (error) {
    explicitError = error
  }
  assert.ok(explicitError instanceof Error)
  assert.match(explicitError.message, /isolated browser window/)
  assert.ok(await waitForFile(logFile, `access login https://${host}`))
})

test('a failed request-headers sign-in does not poison the next request sign-in mode', async (t) => {
  if (process.platform === 'win32') return
  const dir = tempDir(t)
  installFakeSigninBrowser(t, dir)
  const { script, logFile } = makeFakeCloudflared(dir)
  const host = 'ztna-stale-meta.example.test'
  const config = {
    cloudflareAccess: {
      enabled: true,
      provider: 'ztna-stale',
      tokenGlob: path.join(dir, `${host}-*-token`),
      loginUrl: `https://${host}`,
      cloudflaredPath: script,
    },
  }
  const made = makeContext({ providers: { 'ztna-stale': { baseURL: `https://${host}/v1` } } })
  const adapter = makeAdapter((model, context, options) => options.fetch(`https://${host}/v1/models`, {}))
  made.ctx.llm.adapters.set('pi-ai', { adapter: adapter.adapter })
  apply(made.ctx, config)
  const snap = adapter.adapter.current()
  const handler = made.handlers.get('llm-pi-ai/request-headers')

  // Missing token with a background purpose throws and starts login. It must
  // not leave its purpose queued for the next request.
  assert.throws(
    () => handler({ provider: 'ztna-stale', baseURL: `https://${host}/v1`, purpose: 'session-title' }, new Headers(), () => {}),
    /Cloudflare Access sign-in required/,
  )
  // A background request prompts instead of opening a browser.
  assert.equal(fs.existsSync(logFile), false)

  // A valid token now lets ordinary inference inject headers and record its
  // own purpose (undefined) for the fetch wrapper.
  writeTokenFile(dir, host, 'kid-valid', makeJwt(Math.floor(Date.now() / 1000) + 3600))
  const headers = new Headers()
  handler({ provider: 'ztna-stale', baseURL: `https://${host}/v1` }, headers, () => {})
  assert.match(headers.get('cookie') ?? '', /^CF_Authorization=/)
  assert.equal(headers.get('accept-encoding'), 'identity')

  // The challenge is now treated as ordinary user inference (direct sign-in),
  // not as the stale background purpose.
  const challengeResponse = () => ({
    ok: false,
    status: 302,
    url: `https://${host}/v1/models`,
    headers: new Headers({
      location: `https://team.cloudflareaccess.com/cdn-cgi/access/login/${host}?kid=abc`,
    }),
  })
  await assert.rejects(
    () => snap.models.streamSimple(
      { provider: 'ztna-stale', baseUrl: `https://${host}/v1` },
      {},
      { fetch: async () => challengeResponse() },
    ),
    (error) => {
      assert.match(error.message, /isolated browser window/)
      assert.doesNotMatch(error.message, /sign-in confirmation prompt/)
      return true
    },
  )
  const logText = await waitForFile(logFile, `access login https://${host}`)
  assert.ok(logText.includes(`access login https://${host}`))
})

// -- model discovery: Cloudflare-aware error and browser sign-in --
test('discovery wrapper starts browser sign-in and returns an actionable error for a known ZTNA endpoint', async (t) => {
  if (process.platform === 'win32') return
  const dir = tempDir(t)
  installFakeSigninBrowser(t, dir)
  const { script, logFile } = makeFakeCloudflared(dir)
  const host = 'ztna-discovery.example.test'
  const config = {
    cloudflareAccess: {
      enabled: true,
      provider: 'ztna-discovery',
      tokenGlob: path.join(dir, `${host}-*-token`),
      loginUrl: `https://${host}`,
      cloudflaredPath: script,
    },
  }
  const { ctx } = makeContext({ providers: { 'ztna-discovery': { baseURL: `https://${host}/v1` } } })
  let originalCalls = 0
  ctx.llm.discoverModels = async () => {
    originalCalls += 1
    throw new Error('original discovery should not run')
  }
  apply(ctx, config)
  await assert.rejects(
    () => ctx.llm.discoverModels('llm-pi-ai', {
      provider: 'ztna-discovery',
      baseURL: `https://${host}/v1`,
      api: 'openai-completions',
    }),
    (error) => {
      assert.match(error.message, /Cloudflare Access sign-in required/)
      assert.match(error.message, /sign-in is running or was started/)
      assert.match(error.message, /Fetch available models/)
      assert.match(error.message, /isolated browser window/)
      assert.doesNotMatch(error.message, /access login/)
      assert.equal(error.message.includes('did not answer with JSON'), false)
      return true
    },
  )
  assert.equal(originalCalls, 0)
  assert.ok(await waitForFile(logFile, `access login https://${host}`))
})

test('discovery wrapper injects the cookie and parses the JSON model listing', async (t) => {
  const dir = tempDir(t)
  const host = 'ztna-discovery-ok.example.test'
  const now = Math.floor(Date.now() / 1000)
  const token = makeJwt(now + 3600)
  writeTokenFile(dir, host, 'kid-valid', token)
  const config = {
    cloudflareAccess: {
      enabled: true,
      provider: 'ztna-discovery-ok',
      tokenGlob: path.join(dir, `${host}-*-token`),
      loginUrl: `https://${host}`,
      cloudflaredPath: '/fake/cloudflared',
    },
  }
  const { ctx } = makeContext({ providers: { 'ztna-discovery-ok': { baseURL: `https://${host}/v1` } } })
  let originalCalls = 0
  ctx.llm.discoverModels = async () => {
    originalCalls += 1
    throw new Error('original discovery should not run')
  }
  apply(ctx, config)
  const originalFetch = globalThis.fetch
  let captured
  globalThis.fetch = async (url, init) => {
    captured = { url: String(url), headers: init.headers }
    return new Response(
      JSON.stringify({
        data: [
          { id: 'model-a', name: 'Model A', context_length: 131072, max_output_tokens: 4096 },
          { id: 'model-b' },
        ],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )
  }
  try {
    const models = await ctx.llm.discoverModels('llm-pi-ai', {
      provider: 'ztna-discovery-ok',
      baseURL: `https://${host}/v1`,
      api: 'openai-completions',
      apiKey: 'typed-key',
    })
    assert.deepEqual(models, [
      { id: 'model-a', name: 'Model A', contextWindow: 131072, maxTokens: 4096 },
      { id: 'model-b', name: 'model-b' },
    ])
    assert.equal(captured.url, `https://${host}/v1/models`)
    assert.equal(captured.headers.get('cookie'), `CF_Authorization=${token}`)
    assert.equal(captured.headers.get('accept-encoding'), 'identity')
    assert.equal(captured.headers.get('authorization'), 'Bearer typed-key')
    assert.equal(captured.headers.get('accept'), 'application/json')
  } finally {
    globalThis.fetch = originalFetch
  }
  assert.equal(originalCalls, 0)
})

test('discovery wrapper detects a challenge on an unknown endpoint, learns the host, and starts sign-in', async (t) => {
  if (process.platform === 'win32') return
  const dir = tempDir(t)
  installFakeSigninBrowser(t, dir)
  const { script, logFile } = makeFakeCloudflared(dir)
  const host = 'new-discovery-ztna.example.test'
  const config = {
    cloudflareAccess: {
      enabled: true,
      provider: 'not-this-route',
      cloudflaredPath: script,
    },
  }
  const { ctx } = makeContext({ providers: {} })
  let originalCalls = 0
  ctx.llm.discoverModels = async () => {
    originalCalls += 1
    throw new Error(`https://${host}/v1/models did not answer with JSON`)
  }
  apply(ctx, config)
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => new Response(null, {
    status: 302,
    headers: {
      location: `https://team.cloudflareaccess.com/cdn-cgi/access/login/${host}?kid=abc`,
      'www-authenticate': `Cloudflare-Access resource_metadata="https://${host}/.well-known/cloudflare-access-protected-resource/v1/models"`,
    },
  })
  try {
    await assert.rejects(
      () => ctx.llm.discoverModels('llm-pi-ai', {
        baseURL: `https://${host}/v1`,
        api: 'openai-completions',
      }),
      (error) => {
        assert.match(error.message, /Cloudflare Access sign-in required/)
        assert.match(error.message, new RegExp(host.replace(/\./g, '\\.')))
        assert.match(error.message, /challenge redirect/)
        assert.match(error.message, /isolated browser window/)
        assert.doesNotMatch(error.message, /access login/)
        assert.equal(error.message.includes('did not answer with JSON'), false)
        return true
      },
    )
  } finally {
    globalThis.fetch = originalFetch
  }
  assert.equal(originalCalls, 1)
  assert.ok(await waitForFile(logFile, `access login https://${host}`))

  // The hostname is learned from the challenge, so the next probe uses the
  // ZTNA branch (missing token -> sign-in error) instead of the original seam.
  await assert.rejects(
    () => ctx.llm.discoverModels('llm-pi-ai', {
      baseURL: `https://${host}/v1`,
      api: 'openai-completions',
    }),
    (error) => {
      assert.match(error.message, /Cloudflare Access sign-in required/)
      assert.equal(error.message.includes('did not answer with JSON'), false)
      return true
    },
  )
  assert.equal(originalCalls, 1)
})

test('discovery wrapper explains an HTML reply instead of only saying it was not JSON', async (t) => {
  const dir = tempDir(t)
  const host = 'ztna-discovery-html.example.test'
  const now = Math.floor(Date.now() / 1000)
  const token = makeJwt(now + 3600)
  writeTokenFile(dir, host, 'kid-valid', token)
  const config = {
    cloudflareAccess: {
      enabled: true,
      provider: 'ztna-discovery-html',
      tokenGlob: path.join(dir, `${host}-*-token`),
      loginUrl: `https://${host}`,
      cloudflaredPath: '/fake/cloudflared',
    },
  }
  const { ctx } = makeContext({ providers: { 'ztna-discovery-html': { baseURL: `https://${host}/v1` } } })
  ctx.llm.discoverModels = async () => { throw new Error('original discovery should not run') }
  apply(ctx, config)
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => new Response('<!doctype html><title>Sign in</title>', {
    status: 200,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  })
  try {
    await assert.rejects(
      () => ctx.llm.discoverModels('llm-pi-ai', {
        provider: 'ztna-discovery-html',
        baseURL: `https://${host}/v1`,
        api: 'openai-completions',
      }),
      (error) => {
        assert.match(error.message, /did not answer with JSON/)
        assert.match(error.message, /HTTP 200/)
        assert.match(error.message, /content-type "text\/html/)
        assert.match(error.message, /sign in from Model Extensions/)
        assert.doesNotMatch(error.message, /access login/)
        return true
      },
    )
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('discovery wrapper leaves plain endpoints and other namespaces on the original seam', async () => {
  const config = {
    cloudflareAccess: {
      enabled: true,
      provider: 'ztna-unrelated',
    },
  }
  const { ctx } = makeContext({ providers: { plain: { baseURL: 'http://127.0.0.1:8000/v1' } } })
  const calls = []
  ctx.llm.discoverModels = async (...args) => {
    calls.push(args)
    return [{ id: 'plain-model', name: 'plain-model' }]
  }
  apply(ctx, config)
  const models = await ctx.llm.discoverModels('llm-pi-ai', {
    provider: 'plain',
    baseURL: 'http://127.0.0.1:8000/v1',
    api: 'openai-completions',
  })
  assert.deepEqual(models, [{ id: 'plain-model', name: 'plain-model' }])
  const other = await ctx.llm.discoverModels('other-namespace', { baseURL: 'https://example.test/v1' })
  assert.deepEqual(other, [{ id: 'plain-model', name: 'plain-model' }])
  assert.equal(calls.length, 2)
})

// -- service + bridge route shape --
test('Cordis service llmPiAiHeadersCloudflare exposes helpers and idempotent ensureLogin', async (t) => {
  const dir = tempDir(t)
  const host = 'svc-login.example.test'
  const config = {
    cloudflareAccess: {
      enabled: true,
      provider: 'ztna-svc',
      loginUrl: `https://${host}`,
      cloudflaredPath: '/fake/cloudflared',
    },
  }
  const { ctx, provided } = makeContext({ providers: { 'ztna-svc': { baseURL: `https://${host}/v1` } }, withService: true })
  apply(ctx, config)
  const service = provided.llmPiAiHeadersCloudflare
  assert.ok(service !== undefined)
  for (const method of ['detectChallenge', 'ztnaFromBaseURL', 'cookieForHostname', 'ensureLogin']) {
    assert.equal(typeof service[method], 'function')
  }
  assert.equal(service.detectChallenge({ headers: { Location: 'https://team.cloudflareaccess.com/cdn-cgi/access/login/svc.example.test' } }).hostname, 'svc.example.test')
  assert.equal(service.ztnaFromBaseURL('https://svc.example.test/v1').hostname, 'svc.example.test')

  const invalid = await service.ensureLogin({ baseURL: 'not-a-url' })
  assert.equal(invalid.ok, false)
  assert.equal(invalid.code, 'invalid-base-url')

  const child = fakeChild()
  const fake = makeFakeSpawn([child])
  const browserChild = fakeChild()
  const browserFake = makeFakeSpawn([browserChild])
  const injected = {
    baseURL: `https://${host}/v1`,
    userInitiated: true,
    spawn: fake.spawn,
    browserSpawn: browserFake.spawn,
    browser: { id: 'chrome', name: 'Google Chrome', path: '/fake/chrome', kind: 'chromium' },
    existsSync: () => true,
    autoDownload: false,
    killProcess: () => {
      const error = new Error('gone')
      error.code = 'ESRCH'
      throw error
    },
  }
  const startedPromise = service.ensureLogin(injected)
  await emitLoginUrl(child, fake, `https://${host}`)
  const started = await startedPromise
  assert.equal(started.ok, true)
  assert.equal(started.code, 'login-started')
  assert.deepEqual(fake.calls[0].args, ['access', 'login', `https://${host}`])
  assert.equal(browserFake.calls.length, 1)
  assert.match(browserFake.calls[0].args[0], /^--user-data-dir=/)
  const already = await service.ensureLogin(injected)
  assert.equal(already.ok, true)
  assert.equal(already.code, 'login-already-running')
  assert.equal(fake.calls.length, 1)
  child.emit('exit', 0, null)
  assert.equal((await started.completion).code, 'logged-in')

  // Applying without ctx.provide/ctx.effect (the existing rotation mock) must stay safe.
  const noService = makeContext({ providers: {} })
  assert.doesNotThrow(() => apply(noService.ctx, config))
})

test('background request-headers prompts in an idle DSH session and opens the browser only after approval', async (t) => {
  if (process.platform === 'win32') return
  const dir = tempDir(t)
  installFakeSigninBrowser(t, dir)
  const { script, logFile } = makeFakeCloudflared(dir)
  const host = 'ztna-bg-prompt.example.test'
  const config = {
    cloudflareAccess: {
      enabled: true,
      provider: 'ztna-bg',
      tokenGlob: path.join(dir, `${host}-*-token`),
      loginUrl: `https://${host}`,
      cloudflaredPath: script,
    },
  }
  const agent = {
    status: 'idle',
    session: { header: { origin: undefined, createdAt: 123 } },
  }
  let askedResolve
  const asked = new Promise((resolve) => { askedResolve = resolve })
  let answerResolve
  const questions = []
  const userQuestions = {
    ask: (request) => {
      questions.push(request)
      askedResolve()
      return new Promise((resolve) => { answerResolve = resolve })
    },
  }
  const agents = { get: () => agent, list: () => [agent] }
  const made = makeContext({ providers: { 'ztna-bg': { baseURL: `https://${host}/v1` } }, agents, userQuestions })
  apply(made.ctx, config)
  const handler = made.handlers.get('llm-pi-ai/request-headers')
  let error
  try {
    handler({ provider: 'ztna-bg', baseURL: `https://${host}/v1`, purpose: 'session-title' }, new Headers(), () => {})
  } catch (caught) {
    error = caught
  }
  assert.ok(error instanceof Error)
  assert.match(error.message, /Cloudflare Access sign-in required/)
  assert.match(error.message, /sign-in confirmation prompt/)
  await asked
  assert.equal(questions.length, 1)
  assert.equal(questions[0].agent, agent)
  assert.equal(questions[0].questions[0].id, 'cloudflare-access-sign-in')
  assert.equal(fs.existsSync(logFile), false)

  answerResolve({ answers: [{ id: 'cloudflare-access-sign-in', selected: ['Open sign-in window'] }] })
  assert.ok(await waitForFile(logFile, `access login https://${host}`))
})

test('background prompt falls back to the Model Extensions notice, dismiss route clears it, explicit sign-in opens directly', async (t) => {
  if (process.platform === 'win32') return
  const dir = tempDir(t)
  installFakeSigninBrowser(t, dir)
  const { script, logFile } = makeFakeCloudflared(dir)
  const host = 'ztna-notice.example.test'
  const config = {
    cloudflareAccess: {
      enabled: true,
      provider: 'ztna-notice',
      tokenGlob: path.join(dir, `${host}-*-token`),
      loginUrl: `https://${host}`,
      cloudflaredPath: script,
    },
  }
  // No idle session is available, so the prompt must fall back to the card.
  const made = makeContext({
    providers: { 'ztna-notice': { baseURL: `https://${host}/v1` } },
    withService: true,
    withRoutes: true,
    agents: { get: () => undefined, list: () => [] },
  })
  apply(made.ctx, config)
  const handler = made.handlers.get('llm-pi-ai/request-headers')
  try {
    handler({ provider: 'ztna-notice', baseURL: `https://${host}/v1`, purpose: 'session-title' }, new Headers(), () => {})
  } catch {
    // The failed background request throws immediately; the notice is recorded.
  }
  const describeRoute = made.routes.find(candidate => candidate.path === '/api/dsh-cf-ztna-helper/describe')
  assert.ok(describeRoute !== undefined)
  let prompt
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const res = makeRes()
    await describeRoute.handler(makeReq({ body: { provider: 'ztna-notice' } }), res)
    const payload = parsePayload(res)
    prompt = payload?.value?.authPrompt
    if (prompt?.state === 'notice') break
    await sleep(20)
  }
  assert.equal(prompt?.hostname, host)
  assert.equal(prompt?.state, 'notice')
  assert.match(prompt?.message ?? '', /Model Extensions/)
  assert.match(prompt?.manualCommand ?? '', new RegExp(`access login https://${host.replace(/\./g, '\\.')}`))
  assert.equal(fs.existsSync(logFile), false)

  const dismissRoute = made.routes.find(candidate => candidate.path === '/api/dsh-cf-ztna-helper/cloudflare-prompt-dismiss')
  assert.ok(dismissRoute !== undefined)
  const forbidden = makeRes()
  await dismissRoute.handler(makeReq({ remoteAddress: '10.0.0.5', body: { hostname: host } }), forbidden)
  assert.equal(forbidden.status, 403)
  const dismissed = makeRes()
  await dismissRoute.handler(makeReq({ body: { hostname: host } }), dismissed)
  assert.equal(dismissed.status, 200)
  assert.equal(parsePayload(dismissed).ok, true)
  const afterDismiss = makeRes()
  await describeRoute.handler(makeReq({ body: { provider: 'ztna-notice' } }), afterDismiss)
  assert.equal(parsePayload(afterDismiss).value.authPrompt, undefined)

  // Explicit user sign-in still starts the browser directly and clears the notice.
  const loginRoute = made.routes.find(candidate => candidate.path === '/api/dsh-cf-ztna-helper/cloudflare-login')
  const explicit = makeRes()
  await loginRoute.handler(makeReq({ body: { baseURL: `https://${host}/v1` } }), explicit)
  assert.equal(parsePayload(explicit).value.code, 'login-started')
  assert.ok(await waitForFile(logFile, `access login https://${host}`))
})

test('background prompt decline suppresses repeated prompts until an explicit user action', async (t) => {
  if (process.platform === 'win32') return
  const dir = tempDir(t)
  installFakeSigninBrowser(t, dir)
  const { script, logFile } = makeFakeCloudflared(dir)
  const host = 'ztna-decline.example.test'
  const config = {
    cloudflareAccess: {
      enabled: true,
      provider: 'ztna-decline',
      tokenGlob: path.join(dir, `${host}-*-token`),
      loginUrl: `https://${host}`,
      cloudflaredPath: script,
    },
  }
  const agent = { status: 'idle', session: { header: { origin: undefined, createdAt: 1 } } }
  let asks = 0
  const userQuestions = {
    ask: async () => {
      asks += 1
      return { answers: [{ id: 'cloudflare-access-sign-in', selected: ['Not now'] }] }
    },
  }
  const made = makeContext({
    providers: { 'ztna-decline': { baseURL: `https://${host}/v1` } },
    withService: true,
    agents: { get: () => agent, list: () => [agent] },
    userQuestions,
  })
  apply(made.ctx, config)
  const handler = made.handlers.get('llm-pi-ai/request-headers')
  try {
    handler({ provider: 'ztna-decline', baseURL: `https://${host}/v1`, purpose: 'session-title' }, new Headers(), () => {})
  } catch {
    // Expected sign-in-required error.
  }
  const service = made.provided.llmPiAiHeadersCloudflare
  let declined
  for (let attempt = 0; attempt < 50; attempt += 1) {
    declined = await service.ensureLogin({ baseURL: `https://${host}/v1` })
    if (declined.code === 'login-declined') break
    await sleep(20)
  }
  assert.equal(declined.code, 'login-declined')
  assert.equal(declined.ok, false)
  assert.equal(asks, 1)
  assert.equal(fs.existsSync(logFile), false)

  const explicitChild = fakeChild()
  const explicitSpawn = makeFakeSpawn([explicitChild])
  const explicitBrowserChild = fakeChild()
  const explicitBrowserSpawn = makeFakeSpawn([explicitBrowserChild])
  const explicitPromise = service.ensureLogin({
    baseURL: `https://${host}/v1`,
    userInitiated: true,
    spawn: explicitSpawn.spawn,
    browserSpawn: explicitBrowserSpawn.spawn,
    browser: { id: 'chrome', name: 'Google Chrome', path: '/fake/chrome', kind: 'chromium' },
    existsSync: () => true,
    autoDownload: false,
    killProcess: () => {
      const error = new Error('gone')
      error.code = 'ESRCH'
      throw error
    },
  })
  await emitLoginUrl(explicitChild, explicitSpawn, `https://${host}`)
  const explicit = await explicitPromise
  assert.equal(explicit.ok, true)
  assert.equal(explicit.code, 'login-started')
  explicitChild.emit('exit', 0, null)
})

test('bridge route cloudflare-login is loopback-only, POST-only, validates JSON, and returns expected shape', async (t) => {
  if (process.platform === 'win32') return
  const dir = tempDir(t)
  installFakeSigninBrowser(t, dir)
  const { script, logFile } = makeFakeCloudflared(dir)
  const host = 'ztna-route.example.test'
  const config = {
    cloudflareAccess: {
      enabled: true,
      provider: 'ztna-route',
      loginUrl: `https://${host}`,
      cloudflaredPath: script,
    },
  }
  const { ctx, routes } = makeContext({ providers: { 'ztna-route': { baseURL: `https://${host}/v1` } }, withService: true, withRoutes: true })
  apply(ctx, config)
  const route = routes.find((candidate) => candidate.path === '/api/dsh-cf-ztna-helper/cloudflare-login')
  assert.ok(route !== undefined)
  assert.equal(route.kind, 'exact')
  assert.equal(typeof route.handler, 'function')
  assert.ok(routes.some((candidate) => candidate.path === '/api/dsh-cf-ztna-helper/cloudflare-check'))
  const onboardingRoute = routes.find((candidate) => candidate.path === '/api/dsh-cf-ztna-helper/cloudflare-onboarding')
  assert.ok(onboardingRoute !== undefined)
  assert.equal(onboardingRoute.kind, 'exact')
  assert.equal(typeof onboardingRoute.handler, 'function')

  // Onboarding route is loopback-only, POST-only, and validates JSON.
  const onboardingForbidden = makeRes()
  await onboardingRoute.handler(makeReq({ remoteAddress: '10.0.0.5', body: {} }), onboardingForbidden)
  assert.equal(onboardingForbidden.status, 403)
  const onboardingGet = makeRes()
  await onboardingRoute.handler(makeReq({ method: 'GET' }), onboardingGet)
  assert.equal(onboardingGet.status, 405)
  const onboardingBadJson = makeRes()
  await onboardingRoute.handler(makeReq({ rawBody: '{bad' }), onboardingBadJson)
  assert.equal(onboardingBadJson.status, 400)
  const onboardingInvalid = makeRes()
  await onboardingRoute.handler(makeReq({ body: { baseURL: 'not-a-url' } }), onboardingInvalid)
  assert.equal(onboardingInvalid.status, 200)
  assert.equal(parsePayload(onboardingInvalid).code, 'invalid-base-url')
  const onboardingValid = makeRes()
  await onboardingRoute.handler(makeReq({ body: { baseURL: `https://${host}/v1/` } }), onboardingValid)
  assert.equal(onboardingValid.status, 200)
  const onboardingPayload = parsePayload(onboardingValid)
  assert.equal(onboardingPayload.ok, true)
  assert.equal(onboardingPayload.value.hostname, host)
  assert.equal(onboardingPayload.value.ready, false)
  assert.equal(onboardingPayload.value.token.status, 'missing')

  // Non-loopback is rejected.
  const forbiddenRes = makeRes()
  await route.handler(makeReq({ remoteAddress: '10.0.0.5', body: {} }), forbiddenRes)
  assert.equal(forbiddenRes.status, 403)
  assert.equal(parsePayload(forbiddenRes).error, 'loopback requests only')

  // GET is rejected.
  const getRes = makeRes()
  await route.handler(makeReq({ method: 'GET' }), getRes)
  assert.equal(getRes.status, 405)

  // Malformed JSON is rejected.
  const badJsonRes = makeRes()
  await route.handler(makeReq({ rawBody: '{bad' }), badJsonRes)
  assert.equal(badJsonRes.status, 400)
  assert.equal(parsePayload(badJsonRes).code, 'bad-request')

  // Invalid baseURL returns the documented failure shape without starting a login.
  const invalidRes = makeRes()
  await route.handler(makeReq({ body: { baseURL: 'not-a-url' } }), invalidRes)
  assert.equal(invalidRes.status, 200)
  assert.deepEqual(parsePayload(invalidRes), {
    ok: false,
    code: 'invalid-base-url',
    message: 'Could not derive a Cloudflare Access hostname from baseURL "not-a-url"',
  })

  // Valid baseURL starts the fake login and returns { ok: true, value: { ok, code, message } }.
  const okRes = makeRes()
  await route.handler(makeReq({ body: { baseURL: `https://${host}/v1` } }), okRes)
  assert.equal(okRes.status, 200)
  const payload = parsePayload(okRes)
  assert.equal(payload.ok, true)
  assert.equal(payload.value.ok, true)
  assert.equal(payload.value.code, 'login-started')
  assert.equal(typeof payload.value.message, 'string')
  assert.ok(await waitForFile(logFile, `access login https://${host}`))
})
