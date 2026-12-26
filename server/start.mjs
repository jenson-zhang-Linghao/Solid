import { createServer } from 'node:http'
import { createReadStream } from 'node:fs'
import { access, stat } from 'node:fs/promises'
import { resolve, extname, isAbsolute, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createCloud } from './cloud.mjs'
import { createNativeSolidWorks } from './native-solidworks.mjs'
import { validatePart } from '../src/project.ts'

const root = fileURLToPath(new URL('../dist', import.meta.url))
const production = process.env.NODE_ENV === 'production'
const host = process.env.HOST ?? '127.0.0.1'
const port = Number(process.env.PORT ?? 4173)
if (!Number.isInteger(port) || port < 0 || port > 65535) throw Error('PORT 无效')
if (production) {
  const origin = process.env.SOLID_CLOUD_ORIGIN
  if (!origin || !origin.startsWith('https://') || new URL(origin).origin !== origin)
    throw Error('生产模式需要完整的 HTTPS SOLID_CLOUD_ORIGIN，末尾无斜杠')
  if (!isAbsolute(process.env.SOLID_CLOUD_DB ?? ''))
    throw Error('生产模式需要持久化卷中的绝对 SOLID_CLOUD_DB 路径')
  process.umask(0o077)
}
await access(resolve(root, 'index.html'))
const content = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
}
const api = createCloud({ validateProject: validatePart })
const native = production ? undefined : createNativeSolidWorks()
let stopping = false
const serve = (req, res) =>
  api.handle(req, res, async () => {
    try {
      const path = decodeURIComponent(new URL(req.url, 'http://workspace.invalid').pathname)
      const asset = path === '/' ? '/index.html' : path
      const file = resolve(root, '.' + asset)
      const type = content[extname(file)]
      if (
        !(req.method === 'GET' || req.method === 'HEAD') ||
        !file.startsWith(root + sep) ||
        !type ||
        !(asset === '/index.html' || asset.startsWith('/assets/'))
      )
        throw Error()
      const info = await stat(file)
      if (!info.isFile()) throw Error()
      res.writeHead(200, {
        'Content-Type': type,
        'Content-Length': info.size,
        'Cache-Control': asset.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
        'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
      })
      if (req.method === 'HEAD') res.end()
      else
        createReadStream(file)
          .on('error', () => res.destroy())
          .pipe(res)
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('未找到页面，请确认已执行 npm run build。')
    }
  })
const server = createServer({ requestTimeout: 90_000 }, (req, res) => {
  const path = req.url?.split('?')[0]
  if (['/healthz', '/readyz'].includes(path) && ['GET', 'HEAD'].includes(req.method)) {
    let ok = path === '/healthz' || !stopping
    if (ok && path === '/readyz') {
      try {
        api.ready()
      } catch {
        ok = false
      }
    }
    res
      .writeHead(ok ? 200 : 503, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      })
      .end(req.method === 'HEAD' ? undefined : JSON.stringify({ ok }))
    return
  }
  if (native) native.handle(req, res, () => serve(req, res))
  else serve(req, res)
})
server.on('close', () => api.close())
function stop() {
  if (stopping) return
  stopping = true
  const deadline = setTimeout(() => server.closeAllConnections(), 10_000)
  deadline.unref()
  server.close(() => clearTimeout(deadline))
}
process.on('SIGTERM', stop)
process.on('SIGINT', stop)
server.listen(port, host, () => {
  const { address, port } = server.address()
  console.log('Solid 工作台 http://' + (address.includes(':') ? '[' + address + ']' : address) + ':' + port)
})
