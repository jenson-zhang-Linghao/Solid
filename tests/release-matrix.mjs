import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { arch, cpus, platform, release, version as osVersion } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import pkg from '../package.json' with { type: 'json' }
import { checkWorkflows, matrixFixtures } from './matrix-workflows.mjs'

const root = 'artifacts/release-matrix'
const runs = join(root, 'runs')
const modes = { webgpu: 'WebGPU', webgl2: 'WebGL 2' }
const candidates = [
  { platform: 'darwin', channel: 'chrome', tier: 'primary' },
  { platform: 'win32', channel: 'chrome', tier: 'primary' },
  { platform: 'linux', channel: 'chrome', tier: 'primary' },
  { platform: 'win32', channel: 'msedge', tier: 'extended' },
]
const schemaVersion = 1
const explain = (error) => (error instanceof Error ? error.message : String(error))
const shortError = (error) => explain(error).slice(0, 3000)

async function publish(path, data) {
  const output = resolve(path)
  await mkdir(dirname(output), { recursive: true })
  await writeFile(output, JSON.stringify(data, null, 2) + '\n')
  console.log('验收报告 ' + output)
}

async function graphics(browser) {
  const client = await browser.newBrowserCDPSession()
  try {
    const info = await client.send('SystemInfo.getInfo')
    const { devices, auxAttributes, featureStatus } = info.gpu
    const renderer = auxAttributes?.glRenderer
    const driver = auxAttributes?.displayType
    const software =
      /swiftshader|llvmpipe|softpipe|lavapipe|software rasterizer|microsoft basic render/i.test(
        [renderer, driver, ...devices.map((device) => device.deviceString)].join(' '),
      )
    return {
      devices: devices.map(
        ({ vendorId, deviceId, vendorString, deviceString, driverVendor, driverVersion }) => ({
          vendorId,
          deviceId,
          vendorString,
          deviceString,
          driverVendor,
          driverVersion,
        }),
      ),
      renderer,
      driver,
      featureStatus: {
        webgpu: featureStatus?.webgpu,
        webgl2: featureStatus?.webgl2,
      },
      softwareRendererDetected: software,
    }
  } finally {
    await client.detach()
  }
}

async function run(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      channel: { type: 'string', default: 'chrome' },
      backend: { type: 'string', default: 'both' },
      headed: { type: 'boolean' },
      output: { type: 'string' },
    },
  })
  if (!['chrome', 'msedge'].includes(values.channel)) throw Error('--channel 必须为 chrome 或 msedge')
  if (values.backend !== 'both' && !Object.hasOwn(modes, values.backend))
    throw Error('--backend 必须为 webgpu、webgl2 或 both')

  const { chromium } = await import('playwright-core')
  const { preview } = await import('vite')
  const startedAt = new Date().toISOString()
  const report = {
    schemaVersion,
    kind: 'solid-browser-matrix-run',
    version: pkg.version,
    startedAt,
    environment: {
      platform: platform(),
      arch: arch(),
      osRelease: release(),
      osVersion: osVersion(),
      cpu: cpus()[0]?.model,
      node: process.version,
      channel: values.channel,
      headless: !values.headed,
    },
    buildIndexSha256: createHash('sha256')
      .update(await readFile('dist/index.html'))
      .digest('hex'),
    fixtures: matrixFixtures,
    rows: [],
  }
  const requested = values.backend === 'both' ? Object.keys(modes) : [values.backend]
  const server = await preview({ preview: { host: '127.0.0.1', port: 0, strictPort: true } })
  try {
    for (const mode of requested) {
      const row = {
        mode,
        expectedBackend: modes[mode],
        forcedWebGL2: mode === 'webgl2',
        actualBackends: {},
        checks: [],
      }
      report.rows.push(row)
      let browser
      try {
        browser = await chromium.launch({ channel: values.channel, headless: !values.headed })
      } catch (error) {
        row.status = 'unavailable'
        row.error = shortError(error)
        console.error(row.expectedBackend, row.status, row.error)
        continue
      }
      try {
        row.browserVersion = browser.version()
        const page = await browser.newPage({ viewport: { width: 1450, height: 960 } })
        if (row.forcedWebGL2)
          await page.addInitScript(() => Object.defineProperty(navigator, 'gpu', { value: undefined }))
        await checkWorkflows(page, server.resolvedUrls.local[0], row)
        row.status = 'passed'
      } catch (error) {
        row.status = 'failed'
        row.error = shortError(error)
      } finally {
        try {
          row.graphics = await graphics(browser)
        } catch (error) {
          row.graphicsError = shortError(error)
        }
        await browser.close()
      }
      console.log(row.expectedBackend, row.status, row.actualBackends)
      if (row.error) console.error(row.error)
    }
  } finally {
    await server.close()
  }
  report.finishedAt = new Date().toISOString()
  const timestamp = startedAt.replace(/[:.]/g, '-')
  const filename = [platform(), arch(), values.channel, values.backend, timestamp].join('-') + '.json'
  await publish(values.output ?? join(runs, filename), report)
  if (report.rows.some((row) => row.status !== 'passed')) process.exitCode = 1
}

async function defaultInputs() {
  try {
    return (await readdir(runs))
      .filter((name) => name.endsWith('.json'))
      .sort()
      .map((name) => join(runs, name))
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }
}

const fixtureMatch = (fixtures) =>
  Object.entries(matrixFixtures).every(
    ([key, entry]) => fixtures?.[key]?.schema === entry.schema && fixtures[key].sha256 === entry.sha256,
  )
const validDate = (value) => typeof value === 'string' && Number.isFinite(Date.parse(value))

async function summarize(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { output: { type: 'string' }, strict: { type: 'boolean' } },
  })
  const inputs = positionals.length ? positionals : await defaultInputs()
  const documents = [],
    ignored = []
  for (const input of inputs) {
    const report = JSON.parse(await readFile(input, 'utf8'))
    if (
      report?.kind !== 'solid-browser-matrix-run' ||
      report.schemaVersion !== schemaVersion ||
      !report.environment ||
      !Array.isArray(report.rows) ||
      !validDate(report.finishedAt) ||
      report.rows.some(
        (row) =>
          !row ||
          !Object.hasOwn(modes, row.mode) ||
          !['passed', 'unavailable', 'failed'].includes(row.status) ||
          !Array.isArray(row.checks) ||
          !row.actualBackends,
      )
    )
      throw Error('浏览器矩阵报告格式无效 · ' + input)
    if (report.version !== pkg.version) {
      ignored.push({ input, reason: '构建版本不同', version: report.version })
    } else if (!fixtureMatch(report.fixtures)) {
      ignored.push({ input, reason: '样件与当前版本不同' })
    } else {
      documents.push({ input, report })
    }
  }
  documents.sort((a, b) => Date.parse(b.report.finishedAt) - Date.parse(a.report.finishedAt))
  const targets = candidates.flatMap((candidate) =>
    Object.entries(modes).map(([mode, expectedBackend]) => {
      const newest = documents.find(
        ({ report }) =>
          report.environment.platform === candidate.platform &&
          report.environment.channel === candidate.channel &&
          report.rows.some((row) => row.mode === mode),
      )
      const request = { ...candidate, mode, expectedBackend }
      if (!newest) return { ...request, status: 'pending' }
      const { input, report } = newest
      const result = report.rows.find((row) => row.mode === mode)
      const environment = {
        ...report.environment,
        browserVersion: result.browserVersion,
        graphics: result.graphics,
      }
      const evidence = {
        input,
        finishedAt: report.finishedAt,
        environment,
        actualBackends: result.actualBackends,
        buildIndexSha256: report.buildIndexSha256,
        checks: result.checks,
      }
      if (result.status !== 'passed')
        return { ...request, status: result.status, ...evidence, reason: result.error }
      const backendMatches = ['part', 'partReload', 'assembly', 'assemblyReload'].every(
        (view) => result.actualBackends[view] === expectedBackend,
      )
      if (
        !backendMatches ||
        result.checks.length !== 4 ||
        result.checks.some((check) => check.status !== 'passed')
      )
        return { ...request, status: 'failed', ...evidence, reason: '场景或实际渲染后端证据不完整' }
      if (!result.graphics?.renderer || result.graphics.softwareRendererDetected !== false)
        return {
          ...request,
          status: 'limited',
          ...evidence,
          reason:
            result.graphicsError ??
            (result.graphics?.softwareRendererDetected
              ? '检测到软件渲染，仍需硬件环境实测'
              : '缺少 GPU 渲染器信息'),
        }
      return { ...request, status: 'verified', ...evidence }
    }),
  )
  const summary = {
    schemaVersion,
    kind: 'solid-browser-matrix-summary',
    version: pkg.version,
    generatedAt: new Date().toISOString(),
    fixtures: matrixFixtures,
    targets,
    ignored,
    independent: ['Windows SolidWorks 原生文件实机验收（V05）'],
  }
  for (const row of targets) console.log(row.platform, row.channel, row.expectedBackend, row.status)
  await publish(values.output ?? join(root, 'summary.json'), summary)
  if (values.strict && targets.some((row) => row.tier === 'primary' && row.status !== 'verified'))
    process.exitCode = 1
}

const [command, ...args] = process.argv.slice(2)
if (command === 'run') await run(args)
else if (command === 'summarize') await summarize(args)
else throw Error('用法 npm run test:matrix 或 npm run report:matrix')
