import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import pkg from '../package.json' with { type: 'json' }
import { digest, exportsTo, files } from './exchange-fixtures.mjs'

const execute = promisify(execFile)
const [mode = 'all', target = 'artifacts/exchange-readback', ...extra] = process.argv.slice(2)
if (!['all', 'export', 'verify'].includes(mode) || extra.length)
  throw Error('用法 npm run test:exchange-readback -- [all|export|verify] [目录]')

const directory = resolve(target)
const manifestPath = join(directory, 'exports.json')
const summaryPath = join(directory, 'readback.json')
const writeJson = (path, json) => writeFile(path, JSON.stringify(json, null, 2) + '\n')
const explain = (error) => (error instanceof Error ? error.message : String(error))

async function exportFiles() {
  await mkdir(directory, { recursive: true })
  const startedAt = new Date().toISOString()
  const manifest = {
    kind: 'solid-exchange-fixtures',
    schemaVersion: 1,
    version: pkg.version,
    startedAt,
    platform: process.platform,
    arch: process.arch,
  }
  await writeJson(manifestPath, { ...manifest, status: 'running' })
  await writeJson(summaryPath, {
    kind: 'solid-exchange-readback',
    schemaVersion: 1,
    version: pkg.version,
    status: 'pending',
    reason: '本批导出文件待独立回读',
  })
  try {
    const evidence = await exportsTo(pathToFileURL(directory + sep))
    const buildIndexSha256 = digest(await readFile('dist/index.html'))
    await writeJson(manifestPath, {
      ...manifest,
      ...evidence,
      buildIndexSha256,
      finishedAt: new Date().toISOString(),
      status: 'passed',
    })
  } catch (error) {
    await writeJson(manifestPath, { ...manifest, status: 'failed', error: explain(error) })
    throw error
  }
}

async function requireUnchanged(manifest) {
  for (const name of files) {
    const bytes = await readFile(join(directory, name))
    const record = manifest.files?.[name]
    if (record?.bytes !== bytes.length || record.sha256 !== digest(bytes))
      throw Error(name + ' 与浏览器导出记录不同，请重新导出')
  }
}

async function independentReader(tool, workspace) {
  const output = join(workspace, tool.name + '.json')
  const path = fileURLToPath(new URL(tool.script, import.meta.url))
  const env = { ...process.env }
  if (tool.pythonPath) env.PYTHONPATH = [tool.pythonPath, env.PYTHONPATH].filter(Boolean).join(delimiter)
  let failure
  try {
    await execute(tool.python, [path, directory, output], { env, timeout: 90000, maxBuffer: 1024 * 1024 })
  } catch (error) {
    failure = error
  }
  let report
  try {
    report = JSON.parse(await readFile(output, 'utf8'))
  } catch (error) {
    const evidence = failure?.stderr || failure?.stdout || explain(failure ?? error)
    const unavailable = failure?.code === 'ENOENT' || /No module named '(FreeCAD|Part|ezdxf)'/.test(evidence)
    return { status: unavailable ? 'unavailable' : 'failed', error: evidence.trim().slice(-2000) }
  }
  const passed = !failure && tool.samples.every((name) => report.samples?.[name]?.status === 'passed')
  return { ...report, status: passed ? 'passed' : 'failed' }
}

async function verifyFiles() {
  const summary = {
    kind: 'solid-exchange-readback',
    schemaVersion: 1,
    startedAt: new Date().toISOString(),
    version: pkg.version,
  }
  await writeJson(summaryPath, { ...summary, status: 'running' })
  try {
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
    if (
      manifest.kind !== 'solid-exchange-fixtures' ||
      manifest.schemaVersion !== 1 ||
      manifest.status !== 'passed'
    )
      throw Error('未找到完整的浏览器导出记录，请先运行 export')
    summary.export = manifest
    await requireUnchanged(manifest)
    const readers = [
      {
        name: 'step',
        script: './exchange-readback-freecad.py',
        python: process.env.SOLID_FREECAD_PYTHON || 'python3',
        pythonPath: process.env.SOLID_FREECAD_PYTHONPATH,
        samples: files.filter((name) => name.endsWith('.step')),
      },
      {
        name: 'dxf',
        script: './exchange-readback-ezdxf.py',
        python: process.env.SOLID_DXF_PYTHON || 'python3',
        pythonPath: process.env.SOLID_DXF_PYTHONPATH,
        samples: files.filter((name) => name.endsWith('.dxf')),
      },
    ]
    const workspace = await mkdtemp(join(tmpdir(), 'solid-exchange-readback-'))
    try {
      const results = await Promise.all(readers.map((reader) => independentReader(reader, workspace)))
      summary.readers = Object.fromEntries(readers.map((reader, i) => [reader.name, results[i]]))
      await requireUnchanged(manifest)
      summary.status = results.every((result) => result.status === 'passed') ? 'passed' : 'failed'
      for (const [name, report] of Object.entries(summary.readers)) {
        console.log(name, report.reader ?? '独立读取器', report.version ?? '', report.status)
        if (report.error) console.error(report.error)
        for (const [file, record] of Object.entries(report.samples ?? {}))
          console.log(' ', file, record.status, record.error ?? '')
      }
    } finally {
      await rm(workspace, { recursive: true, force: true })
    }
  } catch (error) {
    summary.status = 'failed'
    summary.error = explain(error)
    console.error(summary.error)
  }
  summary.finishedAt = new Date().toISOString()
  await writeJson(summaryPath, summary)
  console.log('独立验收报告', summaryPath)
  if (summary.status !== 'passed') process.exitCode = 1
}

if (mode !== 'verify') await exportFiles()
if (mode !== 'export') await verifyFiles()
