import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { nativeLimits, nativeType, readNativeDocument } from '../src/nativeSolidWorks.ts'

const endpoint = '/api/native-solidworks'
const run = promisify(execFile)
const adapter = fileURLToPath(new URL('../tools/solidworks/Import-SolidWorks.ps1', import.meta.url))
const issues = {
  INPUT: '请选择真实的 SolidWorks 原生文件。',
  SESSION: '桥接器需要空闲的 Windows 桌面会话。请关闭运行中的 SolidWorks 后重试。',
  INSTALL: 'Windows 桥接器缺少 SOLIDWORKS 或其官方 API 程序集。',
  OPEN: 'SolidWorks 未能打开文件。请检查文件版本、文件是否完整及桌面许可证。',
  ASSEMBLY: 'SolidWorks 未能读取活动装配配置。',
  ASSEMBLY_LIMIT: '装配超过 12,000 个组件或 32 层。',
  DRAWING: 'SolidWorks 未能读取工程图图纸或视图，或图纸超过上限。',
  PDF: 'SolidWorks PDF 导出接口不可用。',
  ACTIVATE: 'SolidWorks 无法激活要导出的文档。',
  PREFERENCES: 'SolidWorks 无法设置 STEP 几何交换选项。',
  EXPORT: 'SolidWorks 未能导出精确几何或图纸。请在桌面端检查文件。',
  REFERENCE: '源文件引用了工作目录之外的模型。请使用 Pack and Go 收集依赖后重试。',
  ASSET: '输出数据不完整，或超过当前浏览器交换上限。',
  ADAPTER: 'SolidWorks 桌面接口调用失败。请检查 Windows 桥接控制台和 API 版本。',
}
class NativeError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}
function windowsBridge() {
  if (process.platform !== 'win32' || process.env.SOLIDWORKS_NATIVE !== '1') return
  const api =
    process.env.SOLIDWORKS_API_DIRECTORY ||
    join(process.env.ProgramFiles || 'C:\\Program Files', 'SOLIDWORKS Corp', 'SOLIDWORKS', 'api', 'redist')
  if (
    !['SolidWorks.Interop.sldworks.dll', 'SolidWorks.Interop.swconst.dll'].every((name) =>
      existsSync(join(api, name)),
    )
  )
    return
  const powershell = join(
    process.env.SystemRoot || 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  )
  if (!existsSync(powershell)) return
  return async (input, output) => {
    try {
      await run(
        powershell,
        [
          '-NoProfile',
          '-NonInteractive',
          '-STA',
          '-File',
          adapter,
          '-InputDocument',
          input,
          '-OutputPackage',
          output,
          '-ApiDirectory',
          api,
        ],
        {
          timeout: 175000,
          maxBuffer: 96 * 1024,
          windowsHide: true,
        },
      )
    } catch (error) {
      const code = /SOLID-NATIVE:([A-Z_]+)/.exec(error.stderr ?? '')?.[1]
      if (!code || code === 'ADAPTER')
        console.error('SolidWorks bridge:', error.stdout || error.stderr || error.code)
      if (error.killed)
        throw new NativeError(504, 'SolidWorks 桌面转换超时。请在 Windows 中检查是否有许可或文件对话框。')
      throw new NativeError(422, (code && issues[code]) || issues.ADAPTER)
    }
  }
}
function send(res, status, data) {
  if (res.destroyed) return
  const body = JSON.stringify(data)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  })
  res.end(body)
}
function local(req) {
  const socket = req.socket.remoteAddress
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(socket)) return false
  try {
    const host = req.headers.host
    const url = new URL('http://' + host)
    return ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname) && url.host === host.toLowerCase()
  } catch {
    return false
  }
}
function nativeFilename(name) {
  return (
    typeof name === 'string' &&
    name.length <= 200 &&
    !!nativeType(name) &&
    !/[<>:"/\\|?*\u0000-\u001f\u007f]/.test(name) &&
    !/^\s|\s$|^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(name)
  )
}
async function readUpload(req) {
  const contentType = req.headers['content-type'] || ''
  const length = Number(req.headers['content-length'])
  const max = nativeLimits.input + nativeLimits.files * 2048
  if (!/^multipart\/form-data\s*;/i.test(contentType))
    throw new NativeError(415, '请选择 SolidWorks 原生文件。')
  if (!Number.isInteger(length) || length < 1 || length > max)
    throw new NativeError(413, '原生文件总大小超出 160 MB 上限。')
  let size = 0
  const upload = Buffer.alloc(length)
  for await (const chunk of req) {
    if (size + chunk.length > length) throw new NativeError(400, '原生文件请求长度无效。')
    chunk.copy(upload, size)
    size += chunk.length
  }
  if (size !== length) throw new NativeError(400, '原生文件提交不完整。')
  let form
  try {
    form = await new Response(upload, { headers: { 'Content-Type': contentType } }).formData()
  } catch {
    throw new NativeError(400, '无法读取上传的原生文件。')
  }
  const roots = form.getAll('root')
  const files = form.getAll('files')
  const root = roots[0]
  if (
    roots.length !== 1 ||
    typeof root !== 'string' ||
    !nativeFilename(root) ||
    !files.length ||
    files.length > nativeLimits.files ||
    form
      .keys()
      .toArray()
      .some((key) => key !== 'files' && key !== 'root')
  )
    throw new NativeError(400, '请选择一个主文件及其依赖。')
  const names = new Set()
  let total = 0
  for (const file of files) {
    if (!(file instanceof File) || !nativeFilename(file.name) || !file.size)
      throw new NativeError(400, '文件名无效，或含不支持的依赖类型。')
    const key = file.name.normalize('NFC').toLowerCase()
    if (names.has(key)) throw new NativeError(400, '依赖文件名重复。请先使用 Pack and Go 生成唯一文件名。')
    names.add(key)
    total += file.size
  }
  if (total > nativeLimits.input) throw new NativeError(413, '原生文件总大小超出 160 MB 上限。')
  if (!files.some((file) => file.name === root)) throw new NativeError(400, '主文件未随依赖一起提交。')
  return { files, root }
}
export function createNativeSolidWorks({ convert = windowsBridge() } = {}) {
  let busy = false
  async function route(req, res) {
    const available = !!convert && local(req)
    if (req.method === 'GET') return send(res, 200, { available })
    if (req.method !== 'POST') return send(res, 405, { error: '不支持此操作。' })
    if (!available) return send(res, 503, { error: '此站点未启用本机 SolidWorks 桌面桥接器。' })
    if (req.headers.origin !== 'http://' + req.headers.host || req.headers['x-solid-client'] !== 'workspace')
      return send(res, 403, { error: '只允许当前本机工作台提交原生文件。' })
    if (busy) return send(res, 409, { error: '桌面桥接器正在处理另一个文件。' })
    busy = true
    let dir, result
    try {
      const { files, root } = await readUpload(req)
      dir = await mkdtemp(join(tmpdir(), 'solid-native-upload-'))
      for (const file of files)
        await writeFile(join(dir, file.name), new Uint8Array(await file.arrayBuffer()), { flag: 'wx' })
      const path = join(dir, 'result.solidworks.json')
      await convert(join(dir, root), path)
      try {
        if ((await stat(path)).size > nativeLimits.package) throw Error('large exchange package')
        result = readNativeDocument(JSON.parse(await readFile(path, 'utf8')))
        if (result.source.file !== root) throw Error('document name mismatch')
      } catch {
        throw new NativeError(502, '桌面桥接器返回了无效的交换包。')
      }
    } finally {
      try {
        if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 3 })
      } finally {
        busy = false
      }
    }
    send(res, 200, result)
  }
  return {
    handle(req, res, next) {
      if (req.url?.split('?')[0] !== endpoint) return next()
      route(req, res).catch((error) => {
        if (res.headersSent || res.destroyed) return
        if (!(error instanceof NativeError)) console.error('Native SolidWorks:', error)
        send(res, error.status ?? 500, { error: error.status ? error.message : '原生文件转换失败。' })
      })
    },
  }
}
