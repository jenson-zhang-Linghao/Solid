import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { createCloud } from '../server/cloud.mjs'
import { validatePart } from '../src/project.ts'
import { initialPhoto, initialMaterial } from '../src/studioSpec.ts'
import { legacyAssembly } from './fixtures/release-matrix/documents.mjs'

async function serve(file) {
  const api = createCloud({ file, validateProject: validatePart })
  const server = createServer((req, res) => api.handle(req, res, () => res.writeHead(404).end()))
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  return {
    url: 'http://127.0.0.1:' + server.address().port,
    async close() {
      await new Promise((resolve) => server.close(resolve))
      api.close()
    },
  }
}

test('accounts, durable revisions, roles, share revocation and concurrent save', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'solid-cloud-api-'))
  const file = join(dir, 'cloud.sqlite')
  const legacy = new DatabaseSync(file)
  legacy.exec(`CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL,
    owner_id TEXT NOT NULL REFERENCES users(id), head TEXT REFERENCES revisions(id), updated INTEGER NOT NULL)`)
  legacy.close()
  let server = await serve(file)
  const fixture = JSON.parse(await readFile(new URL('../examples/recess-case.json', import.meta.url)))
  const password = 'isolated-test-credentials'
  const sessions = new Map()
  async function request(
    path,
    { as, body, method = body ? 'POST' : 'GET', token, origin, status = 200 } = {},
  ) {
    const headers = { Accept: 'application/json' }
    if (as && sessions.has(as)) headers.Cookie = sessions.get(as)
    if (method !== 'GET') {
      headers.Origin = origin ?? server.url
      headers['X-Solid-Client'] = 'workspace'
    }
    if (body) headers['Content-Type'] = 'application/json'
    if (token) headers.Authorization = 'Bearer ' + token
    const reply = await fetch(server.url + '/api/cloud' + path, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
    })
    const data = await reply.json()
    assert.ok([status].flat().includes(reply.status), reply.status + ' ' + JSON.stringify(data).slice(0, 500))
    if (reply.headers.has('Set-Cookie') && as) {
      const cookie = reply.headers.get('Set-Cookie')
      assert.match(cookie, /HttpOnly/)
      assert.match(cookie, /SameSite=Lax/)
      sessions.set(as, cookie.split(';')[0])
    }
    return data
  }
  try {
    for (const username of ['owner', 'editor', 'reader', 'outsider'])
      await request('/register', { as: username, body: { username, password }, status: 201 })
    await request('/login', { body: { username: 'owner', password: 'wrong-test-password' }, status: 401 })
    assert.equal((await request('/session', { as: 'reader' })).user.username, 'reader')
    const upload = { part: fixture, requestId: randomUUID() }
    const first = await request('/projects', { as: 'owner', body: upload, status: 201 })
    assert.equal(first.project.documentKind, 'part')
    assert.equal(
      (await request('/projects', { as: 'owner', body: upload, status: 201 })).project.id,
      first.project.id,
    )
    assert.equal((await request('/projects', { as: 'owner' })).projects.length, 1)
    const path = '/projects/' + first.project.id
    const initial = first.revision.id
    assert.deepEqual((await request(path + '/revisions/head', { as: 'owner' })).part, fixture)
    await request(path, { as: 'outsider', status: 404 })
    await request(path + '/revisions/head', { status: 401 })
    await request(path + '/members', { as: 'owner', body: { username: 'editor', role: 'editor' } })
    await request(path + '/members', { as: 'owner', body: { username: 'reader', role: 'viewer' } })
    await request(path + '/members', {
      as: 'editor',
      body: { username: 'outsider', role: 'editor' },
      status: 403,
    })
    await request(path + '/members', {
      as: 'owner',
      origin: 'https://other.invalid',
      body: { username: 'outsider', role: 'editor' },
      status: 403,
    })
    const share = await request(path + '/shares', { as: 'owner', body: {}, status: 201 })
    const appearance = {
      photo: { ...initialPhoto(0), light: 60, fillPower: 80 },
      camera: { angle: [0.5, 0.4, 0], target: [0, 6, 0], span: 120, zoom: 1.25 },
      ratio: 0,
      size: 2048,
      materials: [initialMaterial(1)],
      faces: [{ face: '1/surface/1/1', material: 1 }],
    }
    const meshCopy = {
      mesh: {
        vertices: [
          [0, 0, 0],
          [25, 0, 0],
          [0, 25, 0],
        ],
        triangles: [0, 1, 2],
      },
      modifiers: [{ id: 1, kind: 'subdivide', enabled: true, levels: 1 }],
      graph: { nodes: [{ id: 1, kind: 'linear', count: 3, step: [30, 0, 0] }], output: 1 },
    }
    const update = {
      part: { ...fixture, name: '设备 A 修改', appearance, meshCopy },
      base: initial,
      requestId: randomUUID(),
    }
    const latest = await request(path + '/revisions', { as: 'owner', body: update, status: 201 })
    const loaded = (await request(path + '/revisions/head', { as: 'owner' })).part
    assert.deepEqual(loaded.appearance, appearance)
    assert.deepEqual(loaded.meshCopy, meshCopy)
    assert.equal((await request('/shared', { token: share.token })).revision.id, initial)
    await request(path + '/revisions', {
      as: 'reader',
      body: { ...update, base: latest.revision.id, requestId: randomUUID() },
      status: 403,
    })
    await request(path + '/revisions', { body: update, token: share.token, status: 401 })
    const other = { part: { ...fixture, name: '设备 B 修改' }, base: initial, requestId: randomUUID() }
    const conflict = await request(path + '/revisions', { as: 'editor', body: other, status: 409 })
    assert.equal(conflict.project.head, latest.revision.id)
    assert.equal(conflict.revision.kind, 'conflict')
    assert.equal(
      (await request(path + '/revisions', { as: 'editor', body: other, status: 409 })).revision.id,
      conflict.revision.id,
    )
    assert.equal(
      (await request(path + '/revisions/' + conflict.revision.id, { as: 'owner' })).part.name,
      other.part.name,
    )
    const restored = await request(path + '/restore', {
      as: 'owner',
      body: { base: latest.revision.id, revision: initial, requestId: randomUUID() },
      status: 201,
    })
    assert.equal(restored.revision.restoredFrom, initial)
    assert.deepEqual((await request(path + '/revisions/head', { as: 'editor' })).part, fixture)
    const race = await Promise.all(
      ['owner', 'editor'].map((as) =>
        request(path + '/revisions', {
          as,
          body: {
            base: restored.revision.id,
            part: { ...fixture, name: as + ' 同时保存' },
            requestId: randomUUID(),
          },
          status: [201, 409],
        }),
      ),
    )
    assert.equal(race.filter((r) => r.conflict).length, 1)
    const winner = race.find((r) => !r.conflict)
    const loser = race.find((r) => r.conflict)
    assert.equal((await request(path + '/revisions/head', { as: 'owner' })).revision.id, winner.revision.id)
    assert.equal(
      (await request(path + '/revisions/' + loser.revision.id, { as: 'owner' })).revision.id,
      loser.revision.id,
    )
    await request(path + '/shares/' + share.id, { as: 'owner', method: 'DELETE' })
    await request('/shared', { token: share.token, status: 404 })
    await request(path + '/members/editor', { as: 'owner', method: 'DELETE' })
    await request(path + '/revisions/head', { as: 'editor', status: 404 })
    await request('/session', { as: 'reader', method: 'DELETE' })
    await request(path, { as: 'reader', status: 401 })
    await server.close()
    server = await serve(file)
    const afterRestart = await request(path, { as: 'owner' })
    assert.equal(afterRestart.project.head, winner.revision.id)
    assert.equal(afterRestart.revisions.length, 6)
    assert.equal(afterRestart.revisions.filter((r) => r.kind === 'conflict').length, 2)
    const login = await request('/login', {
      as: 'new-device',
      body: { username: 'owner', password },
    })
    assert.equal(login.user.username, 'owner')
    assert.notEqual(sessions.get('new-device'), sessions.get('owner'))
    assert.equal(
      (await request(path + '/revisions/head', { as: 'new-device' })).revision.id,
      winner.revision.id,
    )
    const assembly = {
      ...legacyAssembly,
      schemaVersion: 2,
      groups: [],
      pages: [],
      next: 6,
      mates: [
        ...legacyAssembly.mates,
        {
          id: 4,
          kind: 'distance',
          value: 62,
          opposite: false,
          a: { instance: 1, ref: 'plane:YZ' },
          b: { instance: 2, ref: 'plane:YZ' },
        },
        {
          id: 5,
          kind: 'angle',
          value: 0,
          opposite: false,
          a: { instance: 1, ref: 'axis:X' },
          b: { instance: 2, ref: 'axis:X' },
        },
      ],
    }
    const assemblyUpload = await request('/projects', {
      as: 'owner',
      body: { assembly, requestId: randomUUID() },
      status: 201,
    })
    const assemblyPath = '/projects/' + assemblyUpload.project.id + '/revisions'
    assert.deepEqual((await request(assemblyPath + '/head', { as: 'owner' })).assembly, assembly)
    await request(assemblyPath, {
      as: 'owner',
      status: 400,
      body: {
        assembly: {
          ...assembly,
          mates: assembly.mates.map((mate) => (mate.kind === 'angle' ? { ...mate, value: 181 } : mate)),
        },
        base: assemblyUpload.revision.id,
        requestId: randomUUID(),
      },
    })
  } finally {
    await server.close()
    await rm(dir, { recursive: true, force: true })
  }
})
