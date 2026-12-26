import { createHash, randomBytes, randomUUID, scrypt as derive, timingSafeEqual } from 'node:crypto'
import { defaultDatabase, openCloudDatabase, schemaVersion, withTransaction } from './database.mjs'
import { promisify } from 'node:util'
import { validatePart } from '../src/project.ts'
import { validateAssembly } from '../src/assembly.ts'
import { applyParameter, parameterConflict } from '../src/parameterOperation.ts'

const scrypt = promisify(derive)
const scryptOptions = { N: 1 << 17, r: 8, p: 1, maxmem: 160 * 1024 * 1024 }
const sessionAge = 7 * 86400
const projectLimit = 48 * 1024 * 1024
const zero = Buffer.alloc(32)
const token = () => randomBytes(32).toString('base64url')
const hash = (value) => createHash('sha256').update(value).digest('hex')
const validToken = (value) => /^[A-Za-z0-9_-]{43}$/.test(value)
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}
function requireValue(ok, status, message) {
  if (!ok) throw new HttpError(status, message)
}

async function json(req, max) {
  requireValue(
    /^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? ''),
    415,
    '请提交 JSON 请求',
  )
  if (Number(req.headers['content-length']) > max) {
    req.resume()
    throw new HttpError(413, '请求超出上传大小限制')
  }
  const chunks = []
  let length = 0
  // Keep the response stream open long enough to return a 413 on chunked requests.
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    length += chunk.length
    if (length > max) {
      req.resume()
      throw new HttpError(413, '请求超出上传大小限制')
    }
    chunks.push(chunk)
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (!value || Array.isArray(value) || typeof value !== 'object') throw Error()
    return value
  } catch {
    throw new HttpError(400, 'JSON 格式无效')
  }
}

const usernamePattern = /^[a-z0-9][a-z0-9._-]{2,31}$/
const asUsername = (value) => (typeof value === 'string' ? value.trim().toLowerCase() : '')
function label(value, fallback) {
  if (value === undefined || value === '') return fallback
  requireValue(typeof value === 'string' && value.length <= 120, 400, '修订说明最多 120 个字符')
  return value.trim() || fallback
}

export function createCloud({
  file = process.env.SOLID_CLOUD_DB || defaultDatabase,
  origin = process.env.SOLID_CLOUD_ORIGIN,
  validateProject = validatePart,
} = {}) {
  const publicOrigin = origin ? new URL(origin).origin : undefined
  const db = openCloudDatabase(file)
  const sql = new Map()
  function statement(query) {
    let result = sql.get(query)
    if (!result) {
      result = db.prepare(query)
      sql.set(query, result)
    }
    return result
  }
  const get = (query, ...params) => statement(query).get(...params)
  const all = (query, ...params) => statement(query).all(...params)
  const run = (query, ...params) => statement(query).run(...params)
  const transaction = (work) => withTransaction(db, work)

  function document(value, kind) {
    if (kind === 'assembly') {
      try {
        return JSON.stringify(validateAssembly(value))
      } catch {
        throw new HttpError(400, '装配结构、配置或引用快照无效')
      }
    }
    requireValue(
      value &&
        value.kind === undefined &&
        value.schemaVersion === 2 &&
        value.unit === 'mm' &&
        typeof value.name === 'string' &&
        value.name.trim() &&
        value.name.length <= 120 &&
        Array.isArray(value.features),
      400,
      '工程格式或单位无效',
    )
    try {
      validateProject?.(value)
    } catch {
      throw new HttpError(400, '工程特征或引用无效')
    }
    return JSON.stringify(value)
  }
  const snapshot = (kind, text) => ({ [kind]: JSON.parse(text) })
  const metaColumns = `r.id, r.seq, r.base, r.restored_from AS restoredFrom, r.kind,
    r.label, r.created, u.username AS author`
  const revisionMeta = (id) =>
    get(
      `SELECT ${metaColumns} FROM revisions r JOIN users u ON u.id = r.author_id
    WHERE r.id = ?`,
      id,
    )
  function summary(id, userId) {
    const row = get(
      `SELECT p.id, p.name, p.head, p.updated, p.document_kind AS documentKind, u.username AS owner,
      CASE WHEN p.owner_id = ? THEN 'owner' ELSE m.role END AS role
      FROM projects p JOIN users u ON u.id = p.owner_id
      LEFT JOIN members m ON m.project_id = p.id AND m.user_id = ?
      WHERE p.id = ? AND (p.owner_id = ? OR m.role IS NOT NULL)`,
      userId,
      userId,
      id,
      userId,
    )
    return row && { ...row, actor: userId }
  }
  function append(project, actor, { base, restoredFrom = null, kind, text, description, requestId = null }) {
    const id = randomUUID()
    const created = Date.now()
    const seq = get(
      'SELECT COALESCE(MAX(seq),0) + 1 AS next FROM revisions WHERE project_id = ?',
      project,
    ).next
    run(
      `INSERT INTO revisions(id,project_id,seq,author_id,base,restored_from,kind,label,created,document,request_id)
      VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
      id,
      project,
      seq,
      actor,
      base,
      restoredFrom,
      kind,
      description,
      created,
      text,
      requestId,
    )
    if (kind !== 'conflict')
      run('UPDATE projects SET head = ?, updated = ? WHERE id = ?', id, created, project)
    return revisionMeta(id)
  }

  let attempts = new Map()
  let windowEnd = 0
  let activeHashes = 0
  function throttle(req) {
    const now = Date.now()
    if (now >= windowEnd) {
      attempts = new Map()
      windowEnd = now + 60_000
    }
    const addr = req.socket.remoteAddress ?? ''
    const count = (attempts.get(addr) ?? 0) + 1
    requireValue(activeHashes < 2 && count <= 20 && attempts.size < 5000, 429, '请求过多，请稍后再试')
    attempts.set(addr, count)
  }
  const sessionKey = (req) => {
    const raw = (req.headers.cookie ?? '').match(/(?:^|;\s*)solid_cloud=([\w-]+)/)?.[1]
    return raw && validToken(raw) ? hash(raw) : ''
  }
  const who = (req) =>
    get(
      `SELECT u.id,u.username FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.key = ? AND s.expires > ?`,
      sessionKey(req),
      Date.now(),
    )
  function requireSession(req, user) {
    requireValue(who(req)?.id === user.id, 401, '登录会话已结束，请重新登录')
  }
  const sessionCookie = (value, age, secure) =>
    'solid_cloud=' +
    value +
    '; Path=/api/cloud; HttpOnly; SameSite=Lax; Max-Age=' +
    age +
    (secure ? '; Secure' : '')

  function send(res, status, data) {
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    })
    res.end(JSON.stringify(data))
  }

  async function route(req, res, path) {
    const method = req.method ?? 'GET'
    const secure = publicOrigin?.startsWith('https:') || !!req.socket.encrypted
    if (method !== 'GET') {
      const expected = publicOrigin ?? 'http' + (secure ? 's' : '') + '://' + req.headers.host
      requireValue(
        req.headers.origin === expected &&
          req.headers['x-solid-client'] === 'workspace' &&
          !['cross-site', 'same-site'].includes(req.headers['sec-fetch-site']),
        403,
        '只允许本站发起写入',
      )
    }
    if (path === '/session' && method === 'GET') return send(res, 200, { user: who(req) ?? null })
    if (path === '/session' && method === 'DELETE') {
      run('DELETE FROM sessions WHERE key = ?', sessionKey(req))
      res.setHeader('Set-Cookie', sessionCookie('', 0, secure))
      return send(res, 200, { user: null })
    }
    if (method === 'POST' && (path === '/register' || path === '/login')) {
      const body = await json(req, 4096)
      const username = asUsername(body.username)
      const password = body.password
      const registering = path === '/register'
      requireValue(
        usernamePattern.test(username) &&
          typeof password === 'string' &&
          password.length >= 12 &&
          password.length <= 128,
        400,
        '账号用 3–32 位字母、数字或 ._-，密码 12–128 位',
      )
      throttle(req)
      const previous = get('SELECT * FROM users WHERE username = ?', username)
      const salt = registering || !previous ? token() : previous.salt
      activeHashes++
      let digest
      try {
        digest = await scrypt(password, salt, 32, scryptOptions)
      } finally {
        activeHashes--
      }
      if (!registering) {
        const match = timingSafeEqual(digest, previous ? Buffer.from(previous.password, 'hex') : zero)
        requireValue(previous && match, 401, '账号或密码错误')
      }
      const user = registering ? { id: randomUUID(), username } : { id: previous.id, username }
      const session = token()
      transaction(() => {
        if (registering) {
          requireValue(!get('SELECT id FROM users WHERE username = ?', username), 409, '该账号已注册')
          run('INSERT INTO users VALUES(?,?,?,?)', user.id, username, salt, digest.toString('hex'))
        }
        run('DELETE FROM sessions WHERE key = ? OR expires <= ?', sessionKey(req), Date.now())
        run('INSERT INTO sessions VALUES(?,?,?)', hash(session), user.id, Date.now() + sessionAge * 1000)
      })
      res.setHeader('Set-Cookie', sessionCookie(session, sessionAge, secure))
      return send(res, registering ? 201 : 200, { user })
    }

    if (path === '/shared' && method === 'GET') {
      const key = (req.headers.authorization ?? '').replace(/^Bearer /, '')
      const share =
        validToken(key) &&
        get(
          `SELECT p.id, p.name, p.document_kind AS documentKind, u.username AS owner, s.revision_id AS revision
        FROM shares s JOIN projects p ON p.id = s.project_id JOIN users u ON u.id = p.owner_id
        WHERE s.key = ?`,
          hash(key),
        )
      requireValue(share, 404, '链接已撤销或不存在')
      const { revision, ...project } = share
      return send(res, 200, {
        project: { ...project, role: 'viewer', head: revision },
        revision: revisionMeta(revision),
        ...snapshot(project.documentKind, get('SELECT document FROM revisions WHERE id = ?', revision).document),
      })
    }

    const user = who(req)
    requireValue(user, 401, '请先登录')
    if (path === '/projects') {
      if (method === 'GET') {
        const projects = all(
          `SELECT p.id, p.name, p.head, p.updated, p.document_kind AS documentKind, u.username AS owner,
          CASE WHEN p.owner_id = ? THEN 'owner' ELSE m.role END AS role
          FROM projects p JOIN users u ON u.id = p.owner_id
          LEFT JOIN members m ON m.project_id = p.id AND m.user_id = ?
          WHERE p.owner_id = ? OR m.role IS NOT NULL ORDER BY p.updated DESC`,
          user.id,
          user.id,
          user.id,
        )
        return send(res, 200, { projects })
      }
      if (method === 'POST') {
        const body = await json(req, projectLimit)
        requireValue(typeof body.requestId === 'string' && uuid.test(body.requestId), 400, '缺少上传请求编号')
        const kind = Object.hasOwn(body, 'assembly') ? 'assembly' : 'part'
        requireValue(!Object.hasOwn(body, kind === 'assembly' ? 'part' : 'assembly'), 400, '请选择一种工程类型')
        const text = document(body[kind], kind)
        const id = body.requestId
        const revision = transaction(() => {
          requireSession(req, user)
          const previous = get('SELECT owner_id, document_kind FROM projects WHERE id = ?', id)
          if (previous) {
            requireValue(previous.owner_id === user.id && previous.document_kind === kind, 409, '此上传请求编号已使用')
            return revisionMeta(get('SELECT id FROM revisions WHERE project_id = ? AND seq = 1', id).id)
          }
          run(
            'INSERT INTO projects(id,name,owner_id,updated,document_kind) VALUES(?,?,?,?,?)',
            id,
            body[kind].name,
            user.id,
            Date.now(),
            kind,
          )
          return append(id, user.id, {
            base: null,
            kind: 'save',
            text,
            description: label(body.label, '首次上传'),
          })
        })
        return send(res, 201, { project: summary(id, user.id), revision })
      }
    }

    const [prefix, id, action, argument, extra] = path.slice(1).split('/')
    requireValue(prefix === 'projects' && uuid.test(id) && extra === undefined, 404, '接口不存在')
    const project = summary(id, user.id)
    requireValue(project, 404, '工程不存在或无访问权限')
    if (action === undefined && method === 'GET') {
      const revisions = all(
        `SELECT ${metaColumns} FROM revisions r JOIN users u ON u.id = r.author_id
        WHERE r.project_id = ? ORDER BY r.seq DESC`,
        id,
      )
      return send(res, 200, { project, revisions })
    }
    const getRevision = (rev) => {
      requireValue(typeof rev === 'string' && uuid.test(rev), 400, '修订编号无效')
      const row = get('SELECT document FROM revisions WHERE id = ? AND project_id = ?', rev, id)
      requireValue(row, 404, '修订不存在')
      return row
    }
    if (action === 'revisions' && argument && method === 'GET') {
      const rev = argument === 'head' ? project.head : argument
      return send(res, 200, {
        project,
        revision: revisionMeta(rev),
        ...snapshot(project.documentKind, getRevision(rev).document),
      })
    }
    if (method === 'POST' && !argument && ['revisions', 'restore'].includes(action)) {
      requireValue(project.role !== 'viewer', 403, '当前工程只有查看权限')
      const body = await json(req, action === 'restore' ? 4096 : projectLimit)
      requireValue(typeof body.requestId === 'string' && uuid.test(body.requestId), 400, '缺少保存请求编号')
      const text = action === 'restore' ? null : document(body[project.documentKind], project.documentKind)
      const result = transaction(() => {
        requireSession(req, user)
        const latest = summary(id, user.id)
        requireValue(latest && latest.role !== 'viewer', 403, '编辑权限已变更')
        const previous = get(
          'SELECT id, kind FROM revisions WHERE project_id = ? AND author_id = ? AND request_id = ?',
          id,
          user.id,
          body.requestId,
        )
        if (previous) return revisionMeta(previous.id)
        getRevision(body.base)
        const conflict = body.base !== latest.head
        const restored = action === 'restore' ? getRevision(body.revision) : null
        return append(id, user.id, {
          base: body.base,
          restoredFrom: restored ? body.revision : null,
          kind: conflict ? 'conflict' : restored ? 'restore' : 'save',
          text: restored?.document ?? text,
          description: label(body.label, restored ? '恢复历史修订' : '保存修订'),
          requestId: body.requestId,
        })
      })
      return send(res, result.kind === 'conflict' ? 409 : 201, {
        project: summary(id, user.id),
        revision: result,
        conflict: result.kind === 'conflict',
      })
    }

    if (action === 'presence' && !argument && ['GET', 'POST'].includes(method)) {
      requireValue(project.documentKind === 'part', 404, '实时参数协作仅支持零件工程')
      const now = Date.now()
      const cutoff = now - 15000
      if (method === 'POST') {
        requireValue(project.role !== 'viewer', 403, '当前工程只有查看权限')
        const body = await json(req, 4096)
        requireValue(typeof body.tab === 'string' && uuid.test(body.tab) &&
          (body.selection === null || Number.isSafeInteger(body.selection) && body.selection > 0), 400, '在线状态无效')
        transaction(() => {
          requireSession(req, user)
          const latest = summary(id, user.id)
          requireValue(latest && latest.role !== 'viewer', 403, '编辑权限已变更')
          run('DELETE FROM presence WHERE updated < ?', cutoff)
          run(`INSERT INTO presence VALUES(?,?,?,?,?) ON CONFLICT(project_id,user_id,tab)
            DO UPDATE SET selection = excluded.selection, updated = excluded.updated`,
          id, user.id, body.tab, body.selection, now)
        })
      }
      const members = all(`SELECT u.username, v.tab, v.selection FROM presence v
        JOIN users u ON u.id = v.user_id JOIN projects p ON p.id = v.project_id
        LEFT JOIN members m ON m.project_id = p.id AND m.user_id = v.user_id
        WHERE v.project_id = ? AND v.updated >= ? AND (v.user_id = p.owner_id OR m.role = 'editor')
        ORDER BY v.updated DESC LIMIT 50`, id, cutoff)
      const latest = summary(id, user.id)
      return send(res, 200, { project: latest, revision: revisionMeta(latest.head), members })
    }
    if (action === 'parameters' && !argument && method === 'POST') {
      requireValue(project.documentKind === 'part' && project.role !== 'viewer', 403, '当前工程不提供参数编辑权限')
      const body = await json(req, 4096)
      requireValue(typeof body.requestId === 'string' && uuid.test(body.requestId), 400, '缺少操作编号')
      const result = transaction(() => {
        requireSession(req, user)
        const latest = summary(id, user.id)
        requireValue(latest && latest.role !== 'viewer', 403, '编辑权限已变更')
        const request = (key) => get(
          'SELECT id, kind FROM revisions WHERE project_id = ? AND author_id = ? AND request_id = ?',
          id, user.id, key,
        )
        const previous = request(body.requestId)
        if (previous) return revisionMeta(previous.id)
        requireValue(body.head === latest.head, 412, '最新修订已变化，请重新核对参数')
        requireValue(body.after === undefined || typeof body.after === 'string' && uuid.test(body.after), 400, '上一项操作编号无效')
        const dependency = body.after === undefined ? null : request(body.after)
        requireValue(body.after === undefined || dependency && dependency.kind !== 'conflict', 409, '上一项操作尚未提交或存在冲突')
        const base = dependency?.id ?? body.base
        const original = JSON.parse(getRevision(base).document)
        const current = JSON.parse(getRevision(latest.head).document)
        let conflict, proposed
        try {
          const candidate = applyParameter(original, body.operation)
          conflict = body.branch === true || parameterConflict(original, current, body.operation)
          proposed = conflict ? candidate : applyParameter(current, body.operation)
        } catch (e) {
          throw new HttpError(400, e instanceof Error ? e.message : '参数操作无效')
        }
        return append(id, user.id, {
          base: conflict ? base : latest.head,
          kind: conflict ? 'conflict' : 'save',
          text: document(proposed, 'part'),
          description: label(body.label, '实时参数修改'),
          requestId: body.requestId,
        })
      })
      return send(res, result.kind === 'conflict' ? 409 : 201, {
        project: summary(id, user.id), revision: result, conflict: result.kind === 'conflict',
        ...snapshot('part', getRevision(result.id).document),
      })
    }

    requireValue(project.role === 'owner', 403, '只有工程所有者可以管理成员和分享')
    if (action === 'members' && !argument && method === 'GET') {
      return send(res, 200, {
        members: all(
          `SELECT u.username,m.role FROM members m
        JOIN users u ON u.id = m.user_id WHERE m.project_id = ? ORDER BY u.username`,
          id,
        ),
      })
    }
    if (action === 'members' && !argument && method === 'POST') {
      const body = await json(req, 4096)
      requireSession(req, user)
      const member = get('SELECT id FROM users WHERE username = ?', asUsername(body.username))
      requireValue(member && member.id !== user.id, 400, '请选择其他已注册账号')
      requireValue(['editor', 'viewer'].includes(body.role), 400, '无效的成员权限')
      run(
        `INSERT INTO members VALUES(?,?,?) ON CONFLICT(project_id,user_id) DO UPDATE SET role = excluded.role`,
        id,
        member.id,
        body.role,
      )
      return send(res, 200, { ok: true })
    }
    if (action === 'members' && argument && method === 'DELETE') {
      run(
        'DELETE FROM members WHERE project_id = ? AND user_id = (SELECT id FROM users WHERE username = ?)',
        id,
        argument,
      )
      return send(res, 200, { ok: true })
    }
    if (action === 'shares' && !argument && method === 'GET') {
      return send(res, 200, {
        shares: all(
          `SELECT s.id,s.created,r.seq FROM shares s
        JOIN revisions r ON s.revision_id = r.id WHERE s.project_id = ? ORDER BY s.created DESC`,
          id,
        ),
      })
    }
    if (action === 'shares' && !argument && method === 'POST') {
      const body = await json(req, 4096)
      requireSession(req, user)
      const revision = body.revision ?? summary(id, user.id).head
      getRevision(revision)
      const key = token()
      const share = randomUUID()
      run('INSERT INTO shares VALUES(?,?,?,?,?)', share, id, revision, hash(key), Date.now())
      return send(res, 201, { id: share, token: key })
    }
    if (action === 'shares' && argument && method === 'DELETE') {
      run('DELETE FROM shares WHERE id = ? AND project_id = ?', argument, id)
      return send(res, 200, { ok: true })
    }
    throw new HttpError(404, '接口不存在')
  }

  return {
    handle(req, res, next) {
      const path = req.url?.split('?')[0] ?? '/'
      if (!path.startsWith('/api/cloud/')) return next()
      route(req, res, path.slice('/api/cloud'.length)).catch((error) => {
        if (!(error instanceof HttpError)) console.error('Cloud API:', error.message)
        if (!res.headersSent)
          send(res, error.status ?? 500, { error: error.status ? error.message : '在线工程服务暂不可用' })
      })
    },
    ready() {
      return schemaVersion(db)
    },
    close() {
      db.close()
    },
  }
}
