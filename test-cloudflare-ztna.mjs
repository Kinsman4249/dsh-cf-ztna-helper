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
  cloudflaredAssetFor,
  cloudflaredServiceStatus,
  cookieForHostname,
  detectCloudflareAccessChallenge,
  downloadCloudflared,
  ensureCloudflareLogin,
  extractCloudflaredFromTgz,
  findCloudflared,
  sha256Hex,
  verifySha256,
  ztnaFromBaseURL,
} from './plugin/cloudflare-ztna.mjs'
import { apply } from './plugin/llm-pi-ai.mjs'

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
  child.kill = (signal) => { child.killCalls.push(signal ?? 'SIGTERM'); return true }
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

function makeFakeCloudflared(dir) {
  const script = path.join(dir, 'fake-cloudflared.sh')
  const logFile = path.join(dir, 'fake-cloudflared.log')
  const quotedLog = logFile.replace(/'/g, "'\\''")
  fs.writeFileSync(script, '#!/bin/sh\nprintf "%s\\n" "$*" >> \'' + quotedLog + '\'\nexit 0\n', { mode: 0o755 })
  try {
    fs.chmodSync(script, 0o755)
  } catch {
    // Best effort on POSIX.
  }
  return { script, logFile }
}

function makeContext({ providers = {}, logger = makeLogger(), withService = false, withRoutes = false } = {}) {
  const store = { 'llm-pi-ai': { providers } }
  const handlers = new Map()
  const routes = []
  const provided = {}
  const settings = { get: (ns) => store[String(ns)] }
  const ctx = {
    llm: { adapters: new Map() },
    settings,
    logger,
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
      assert.match(error.message, /cloudflared access login https:\/\/ztna\.example\.test/)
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
      assert.match(error.message, /cloudflared access login https:\/\/ztna\.example\.test/)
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
  const darwin = findCloudflared({
    platform: 'darwin',
    env: { HOME: '/Users/tester' },
    existsSync: (candidate) => candidate === '/opt/homebrew/bin/cloudflared',
    probe: () => { throw new Error('probe should not run') },
  })
  assert.equal(darwin, '/opt/homebrew/bin/cloudflared')

  const linux = findCloudflared({
    platform: 'linux',
    env: { HOME: '/home/tester' },
    existsSync: (candidate) => candidate === '/home/tester/.local/bin/cloudflared',
    probe: () => undefined,
  })
  assert.equal(linux, '/home/tester/.local/bin/cloudflared')

  const winLocal = findCloudflared({
    platform: 'win32',
    env: { USERPROFILE: 'C:\\Users\\tester' },
    existsSync: (candidate) => candidate === path.join('C:\\Users\\tester', '.local', 'bin', 'cloudflared.exe'),
    probe: () => undefined,
  })
  assert.equal(winLocal, path.join('C:\\Users\\tester', '.local', 'bin', 'cloudflared.exe'))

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
    existsSync: (candidate) => candidate === '/custom/bin/cloudflared',
    probe: () => undefined,
  })
  assert.equal(explicit, '/custom/bin/cloudflared')

  const viaProbe = findCloudflared({
    platform: 'linux',
    env: { HOME: '/home/tester' },
    existsSync: (candidate) => candidate === '/path/from/probe/cloudflared',
    probe: (platform) => {
      seenPlatforms.push(platform)
      return '/path/from/probe/cloudflared\n'
    },
  })
  assert.equal(viaProbe, '/path/from/probe/cloudflared')
  assert.deepEqual(seenPlatforms, ['linux'])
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
test('ensureCloudflareLogin: starts once per hostname, logs login URL, resolves completion on exit', async () => {
  const host = 'login.example.test'
  const loginUrl = `https://${host}`
  const firstChild = fakeChild()
  const secondChild = fakeChild()
  const fake = makeFakeSpawn([firstChild, secondChild])
  const logger = makeLogger()
  const common = {
    hostname: host,
    loginUrl,
    cloudflaredPath: '/fake/cloudflared',
    spawn: fake.spawn,
    existsSync: () => true,
    autoDownload: false,
    logger,
  }

  const first = await ensureCloudflareLogin(common)
  assert.equal(first.ok, true)
  assert.equal(first.code, 'login-started')
  assert.equal(fake.calls.length, 1)
  assert.deepEqual(fake.calls[0].args, ['access', 'login', loginUrl])
  assert.equal(fake.calls[0].options.detached, true)
  assert.equal(firstChild.unrefCalled, true)

  const second = await ensureCloudflareLogin(common)
  assert.equal(second.ok, true)
  assert.equal(second.code, 'login-already-running')
  assert.equal(fake.calls.length, 1)

  firstChild.stderr.emit('data', 'Opening browser: https://login.example.test/cdn-cgi/access/cli?token=abc\n')
  await sleep(10)
  assert.ok(logger.infoMessages.some((message) => message.includes('Cloudflare login URL: https://login.example.test/cdn-cgi/access/cli?token=abc')))

  firstChild.emit('exit', 0, null)
  const completed = await first.completion
  assert.equal(completed.ok, true)
  assert.equal(completed.code, 'logged-in')

  // Lock cleared: the next call starts a fresh sign-in.
  const third = await ensureCloudflareLogin(common)
  assert.equal(third.code, 'login-started')
  assert.equal(fake.calls.length, 2)
  secondChild.emit('exit', 1, null)
  const failed = await third.completion
  assert.equal(failed.ok, false)
  assert.equal(failed.code, 'login-failed')
  assert.equal(failed.message.includes(host), true)
})

test('ensureCloudflareLogin: no-cloudflared, spawn-error, timeout, and spawn error event codes', async () => {
  const noSpawn = makeFakeSpawn([fakeChild()])
  const missing = await ensureCloudflareLogin({
    hostname: 'nocf.example.test',
    loginUrl: 'https://nocf.example.test',
    spawn: noSpawn.spawn,
    existsSync: () => false,
    probe: () => undefined,
    autoDownload: false,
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
    existsSync: () => true,
    autoDownload: false,
  })
  assert.equal(spawnError.ok, false)
  assert.equal(spawnError.code, 'spawn-error')
  assert.match(spawnError.message, /spawn boom/)

  const timeoutChild = fakeChild()
  const timeoutSpawn = makeFakeSpawn([timeoutChild])
  const timeout = await ensureCloudflareLogin({
    hostname: 'timeout.example.test',
    loginUrl: 'https://timeout.example.test',
    spawn: timeoutSpawn.spawn,
    existsSync: () => true,
    autoDownload: false,
    timeoutMs: 20,
  })
  assert.equal(timeout.code, 'login-started')
  const keepAlive = setTimeout(() => {}, 100)
  const timedOut = await timeout.completion
  clearTimeout(keepAlive)
  assert.equal(timedOut.ok, false)
  assert.equal(timedOut.code, 'timeout')
  assert.equal(timeoutChild.killCalls.length, 1)

  const errorChild = fakeChild()
  const errorSpawn = makeFakeSpawn([errorChild])
  const errored = await ensureCloudflareLogin({
    hostname: 'error-event.example.test',
    loginUrl: 'https://error-event.example.test',
    spawn: errorSpawn.spawn,
    existsSync: () => true,
    autoDownload: false,
  })
  assert.equal(errored.code, 'login-started')
  errorChild.emit('error', new Error('ENOENT'))
  const spawnEventError = await errored.completion
  assert.equal(spawnEventError.ok, false)
  assert.equal(spawnEventError.code, 'spawn-error')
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
  assert.match(missingError.message, new RegExp(`cloudflared access login https://${missingHost.replace(/\./g, '\\.')}`))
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
      assert.match(error.message, /cloudflared access login https:\/\/new-ztna\.example\.test/)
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
  const injected = {
    baseURL: `https://${host}/v1`,
    spawn: fake.spawn,
    existsSync: () => true,
    autoDownload: false,
  }
  const started = await service.ensureLogin(injected)
  assert.equal(started.ok, true)
  assert.equal(started.code, 'login-started')
  assert.deepEqual(fake.calls[0].args, ['access', 'login', `https://${host}`])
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

test('bridge route cloudflare-login is loopback-only, POST-only, validates JSON, and returns expected shape', async (t) => {
  if (process.platform === 'win32') return
  const dir = tempDir(t)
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
  const route = routes.find((candidate) => candidate.path === '/api/dsh-llm-pi-ai-headers/cloudflare-login')
  assert.ok(route !== undefined)
  assert.equal(route.kind, 'exact')
  assert.equal(typeof route.handler, 'function')
  assert.ok(routes.some((candidate) => candidate.path === '/api/dsh-llm-pi-ai-headers/cloudflare-check'))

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
