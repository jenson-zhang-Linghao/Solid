import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { request as upstream } from 'node:http'
import { createServer, request } from 'node:https'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { drawingAssembly } from './fixtures/release-matrix/documents.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))

function start(release, env) {
  const child = spawn(process.execPath, ['server/start.mjs'], {
    cwd: release,
    env: { ...process.env, HOST: '127.0.0.1', PORT: '0', ...env },
    stdio: 'pipe',
  })
  let logs = ''
  const ready = new Promise((done, fail) => {
    const timeout = setTimeout(() => fail(Error('服务启动超时 · ' + logs)), 10000)
    child.stderr.on('data', (data) => {
      logs += data
    })
    child.stdout.on('data', (data) => {
      logs += data
      const port = /http:\/\/127\.0\.0\.1:(\d+)/.exec(logs)?.[1]
      if (port) {
        clearTimeout(timeout)
        done(Number(port))
      }
    })
    child.once('error', fail)
    child.once('exit', () => {
      clearTimeout(timeout)
      fail(Error(logs))
    })
  })
  return {
    ready,
    async stop() {
      if (child.exitCode !== null || child.signalCode !== null) return
      const exited = once(child, 'exit')
      child.kill('SIGTERM')
      await exited
    },
  }
}

test(
  'isolated HTTPS release, SQLite upgrade and restore, and permission-safe rollback',
  { timeout: 60000 },
  async () => {
    const dir = await mkdtemp(join(tmpdir(), 'solid-deploy-'))
    const bundle = join(dir, 'release')
    const legacy = process.env.SOLID_LEGACY_RELEASE
    const db = join(dir, 'workspace.sqlite'),
      before = join(dir, 'pre-upgrade.sqlite')
    const backup = join(dir, 'online.sqlite'),
      restored = join(dir, 'restored.sqlite')
    const keyFile = join(dir, 'local.key'),
      certFile = join(dir, 'local.crt')
    const cli = (args, release = bundle) =>
      JSON.parse(
        execFileSync(process.execPath, ['server/cloud-db.mjs', ...args], { cwd: release, encoding: 'utf8' }),
      )
    const checks = []
    let proxy, app, port
    try {
      execFileSync(process.execPath, ['tools/package-release.mjs', bundle], { cwd: root })
      await assert.rejects(stat(join(bundle, 'node_modules')), { code: 'ENOENT' })
      execFileSync(
        'openssl',
        [
          'req',
          '-x509',
          '-newkey',
          'rsa:2048',
          '-nodes',
          '-days',
          '1',
          '-keyout',
          keyFile,
          '-out',
          certFile,
          '-subj',
          '/CN=127.0.0.1',
          '-addext',
          'subjectAltName=IP:127.0.0.1',
        ],
        { stdio: 'ignore' },
      )
      const ca = await readFile(certFile)
      proxy = createServer({ cert: ca, key: await readFile(keyFile) }, (req, res) => {
        const next = upstream(
          { hostname: '127.0.0.1', port, path: req.url, method: req.method, headers: req.headers },
          (reply) => {
            res.writeHead(reply.statusCode, reply.headers)
            reply.pipe(res)
          },
        )
        next.on('error', () => {
          req.unpipe(next)
          req.resume()
          if (!res.headersSent) res.writeHead(502).end()
        })
        req.pipe(next)
      }).listen(0, '127.0.0.1')
      await once(proxy, 'listening')
      const origin = 'https://127.0.0.1:' + proxy.address().port
      const cookies = new Map()
      function wire(path, method, headers = {}, body) {
        return new Promise((done, fail) => {
          const req = request(origin + path, { method, ca, headers }, (res) => {
            const chunks = []
            res.on('data', (chunk) => chunks.push(chunk))
            res.on('error', fail)
            res.on('end', () =>
              done({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString() }),
            )
          })
          req.on('error', (error) => fail(new Error('HTTPS ' + method + ' ' + path + ' · ' + error.message)))
          req.setTimeout(10000, () => req.destroy(Error('HTTPS 请求超时 · ' + path)))
          req.end(body)
        })
      }
      async function api(
        path,
        {
          as,
          token,
          method,
          payload,
          status = 200,
          explicitCookie,
          cross = false,
          withoutMarker = false,
        } = {},
      ) {
        method ??= payload ? 'POST' : 'GET'
        const headers = { Origin: cross ? 'https://different.invalid' : origin }
        if (!withoutMarker) headers['X-Solid-Client'] = 'workspace'
        if (explicitCookie || cookies.get(as)) headers.Cookie = explicitCookie || cookies.get(as)
        if (token) headers.Authorization = 'Bearer ' + token
        const body = payload ? JSON.stringify(payload) : undefined
        if (body)
          Object.assign(headers, {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(body),
          })
        const result = await wire('/api/cloud' + path, method, headers, body)
        assert.equal(result.status, status, result.text.slice(0, 600))
        assert.equal(result.headers['cache-control'], 'no-store')
        if (as && result.headers['set-cookie']) {
          const cookie = result.headers['set-cookie'][0]
          for (const flag of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/api/cloud'])
            assert.ok(cookie.includes(flag))
          cookies.set(as, cookie.split(';')[0])
        }
        return JSON.parse(result.text)
      }
      async function boot(file, release = bundle) {
        app = start(release, {
          NODE_ENV: release === bundle ? 'production' : 'development',
          SOLID_CLOUD_DB: file,
          SOLID_CLOUD_ORIGIN: origin,
        })
        port = await app.ready
      }
      const password = 'test-deployment-passphrase'
      const credentials = (username) => ({ username, password })
      const modify = (path, as, base, part) =>
        api(path + '/revisions', {
          as,
          status: 201,
          payload: { base, part, requestId: randomUUID() },
        })
      const part = drawingAssembly.revisions[0].part
      const names = ['owner', 'editor', 'viewer', 'revoked']
      await boot(db, legacy || bundle)
      for (const as of names) await api('/register', { as, status: 201, payload: credentials(as) })
      const first = await api('/projects', {
        as: 'owner',
        payload: { part, requestId: randomUUID() },
        status: 201,
      })
      const path = '/projects/' + first.project.id
      for (const as of names.slice(1))
        await api(path + '/members', {
          as: 'owner',
          payload: { username: as, role: as === 'viewer' ? 'viewer' : 'editor' },
        })
      const old = await modify(path, 'editor', first.revision.id, { ...part, name: '升级前已保存修订' })
      await app.stop()
      if (!legacy) {
        const older = new DatabaseSync(db)
        older.exec('PRAGMA user_version=0')
        older.close()
      }
      assert.equal(cli(['backup', db, before]).before.schema, 0)
      await boot(db)
      assert.equal((await wire('/readyz', 'GET')).status, 200)
      assert.equal((await wire('/healthz', 'HEAD')).text, '')
      const index = await wire('/', 'GET')
      assert.equal(index.status, 200)
      const asset = /src="(\/assets\/[^"]+\.js)"/.exec(index.text)?.[1]
      assert.ok(asset)
      assert.match((await wire(asset, 'HEAD')).headers['cache-control'], /immutable/)
      assert.equal((await wire('/server/cloud.mjs', 'GET')).status, 404)
      assert.equal((await wire('/api/native-solidworks/status', 'GET')).status, 404)
      assert.equal(cli(['check', db]).schema, 1)
      assert.equal((await api(path + '/revisions/head', { as: 'editor' })).revision.id, old.revision.id)
      const limit = await new Promise((done, fail) => {
        const req = upstream(
          {
            hostname: '127.0.0.1',
            port,
            path: '/api/cloud/projects',
            method: 'POST',
            headers: {
              Cookie: cookies.get('owner'),
              Origin: origin,
              'X-Solid-Client': 'workspace',
              'Content-Type': 'application/json',
              'Content-Length': 48 * 1024 * 1024 + 1,
              Expect: '100-continue',
              Connection: 'close',
            },
          },
          (res) => {
            res.setEncoding('utf8')
            let text = ''
            res.on('data', (chunk) => {
              text += chunk
            })
            res.on('end', () => {
              done({ status: res.statusCode, text })
              req.destroy()
            })
            res.on('error', fail)
          },
        )
        req.once('error', fail)
        req.setTimeout(5000, () => req.destroy(Error('超限请求未返回状态')))
        req.flushHeaders()
      })
      assert.equal(limit.status, 413, limit.text)
      assert.match(limit.text, /请求超出上传大小限制/)
      checks.push('production-bundle-https-headers-readiness', 'schema-0-upgrade', '48-mib-cloud-limit')
      const asm = await api('/projects', {
        as: 'owner',
        status: 201,
        payload: { assembly: drawingAssembly, requestId: randomUUID() },
      })
      const asmPath = '/projects/' + asm.project.id
      const share = await api(asmPath + '/shares', { as: 'owner', status: 201, payload: {} })
      assert.deepEqual((await api('/shared', { token: share.token })).assembly, drawingAssembly)
      const queued = {
        base: first.revision.id,
        part: { ...part, name: '独立冲突内容' },
        requestId: randomUUID(),
      }
      const conflict = await api(path + '/revisions', { as: 'editor', payload: queued, status: 409 })
      assert.equal(
        (await api(path + '/revisions', { as: 'editor', payload: queued, status: 409 })).revision.id,
        conflict.revision.id,
      )
      await api(path + '/revisions', { as: 'viewer', payload: queued, status: 403 })
      await api(path + '/revisions', { as: 'owner', payload: queued, cross: true, status: 403 })
      await api(path + '/revisions', { as: 'owner', payload: queued, withoutMarker: true, status: 403 })
      const snapshot = cli(['backup', db, backup])
      assert.equal(snapshot.before.projects, 2)
      assert.equal(snapshot.before.revisions, 4)
      if (process.platform !== 'win32') assert.equal((await stat(backup)).mode & 0o777, 0o600)
      checks.push(
        'online-backup',
        'snapshot-references',
        'stale-write-conflict-and-idempotent-retry',
        'readonly-and-origin-denied',
      )

      await api(path + '/members', { as: 'owner', payload: { username: 'editor', role: 'viewer' } })
      await api(path + '/members/revoked', { as: 'owner', method: 'DELETE' })
      await api(asmPath + '/shares/' + share.id, { as: 'owner', method: 'DELETE' })
      const cookie = cookies.get('owner')
      await api('/session', { as: 'owner', method: 'DELETE' })
      await api(path + '/revisions', { explicitCookie: cookie, payload: queued, status: 401 })
      await api(path + '/revisions', { as: 'revoked', payload: queued, status: 404 })
      await api(path + '/revisions', { as: 'editor', payload: queued, status: 403 })
      await api('/shared', { token: share.token, status: 404 })
      await api('/login', { as: 'owner', payload: credentials('owner') })
      const current = await modify(path, 'owner', old.revision.id, { ...part, name: '备份之后的修订' })
      checks.push('session-logout-member-and-share-revocation')

      const summary = cli(['restore', backup, restored, '--permissions', db])
      assert.equal(summary.after.sessions, 0)
      assert.equal(summary.after.shares, 0)
      assert.equal(summary.after.members, 2)
      assert.throws(() => cli(['restore', backup, restored]), /目标已存在/)
      await writeFile(join(dir, 'corrupt.sqlite'), 'broken database')
      assert.throws(() => cli(['restore', join(dir, 'corrupt.sqlite'), join(dir, 'invalid.sqlite')]))
      await assert.rejects(stat(join(dir, 'invalid.sqlite')), { code: 'ENOENT' })
      assert.equal(cli(['restore', backup, join(dir, 'regrant.sqlite')]).after.members, 0)
      await app.stop()
      await boot(restored)
      await api(path, { as: 'owner', status: 401 })
      await api('/shared', { token: share.token, status: 404 })
      for (const as of names) await api('/login', { as, payload: credentials(as) })
      assert.equal((await api(path, { as: 'editor' })).project.role, 'viewer')
      await api(path, { as: 'revoked', status: 404 })
      assert.equal((await api(path + '/revisions/head', { as: 'owner' })).revision.id, old.revision.id)
      assert.deepEqual(
        (await api(path + '/revisions/' + conflict.revision.id, { as: 'owner' })).part,
        queued.part,
      )
      assert.deepEqual((await api(asmPath + '/revisions/head', { as: 'owner' })).assembly, drawingAssembly)
      await app.stop()
      await boot(db)
      assert.equal(
        (await api(path + '/revisions/head', { explicitCookie: cookie, status: 401 })).error,
        '请先登录',
      )
      await api('/login', { as: 'owner', payload: credentials('owner') })
      assert.equal((await api(path + '/revisions/head', { as: 'owner' })).revision.id, current.revision.id)
      await app.stop()
      const rollback = join(dir, 'rollback.sqlite')
      cli(['restore', before, rollback, '--permissions', db])
      await boot(rollback, legacy || bundle)
      await api('/login', { as: 'owner', payload: credentials('owner') })
      assert.equal((await api(path + '/revisions/head', { as: 'owner' })).revision.id, old.revision.id)
      assert.equal((await api(path, { as: 'owner' })).revisions.length, 2)
      await app.stop()
      const future = join(dir, 'future.sqlite')
      cli(['backup', db, future])
      const unknown = new DatabaseSync(future)
      unknown.exec('PRAGMA user_version=99')
      unknown.close()
      await assert.rejects(boot(future), /数据库版本高于当前程序支持范围/)
      await assert.rejects(
        start(bundle, {
          NODE_ENV: 'production',
          SOLID_CLOUD_ORIGIN: 'http://127.0.0.1',
          SOLID_CLOUD_DB: join(dir, 'refused.sqlite'),
        }).ready,
        /生产模式需要完整的 HTTPS/,
      )
      await assert.rejects(stat(join(dir, 'refused.sqlite')), { code: 'ENOENT' })
      checks.push(
        'new-path-restore-with-least-privilege',
        'corrupt-and-future-schema-rejected',
        'rollback-and-post-snapshot-head-retained',
      )
      const output = resolve(process.env.SOLID_DEPLOY_REPORT ?? 'artifacts/deployment/verification.json')
      await mkdir(dirname(output), { recursive: true })
      await writeFile(
        output,
        JSON.stringify(
          {
            status: 'passed',
            node: process.version,
            platform: process.platform,
            legacy: legacy ? 'v0.93 executable' : 'schema-0 fixture',
            checks,
            snapshot: snapshot.before,
            restored: summary.after,
            countedOperations: { projects: 2, backedUpRevisions: 4 },
          },
          null,
          2,
        ) + '\n',
      )
      console.log('生产包、HTTPS、在线快照、库迁移、原版回退、权限和冲突保留通过，报告 ' + output)
    } finally {
      await app?.stop()
      if (proxy) await new Promise((done) => proxy.close(done))
      await rm(dir, { recursive: true, force: true })
    }
  },
)
