import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, open, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { arch, cpus, platform, release, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { chromium } from 'playwright-core'
import { preview } from 'vite'
import pkg from '../package.json' with { type: 'json' }
import { capacityAssembly } from './fixtures/release-matrix/capacity.mjs'
import { measureMemory, orbit, rounded, score } from './performance-metrics.mjs'

const { values } = parseArgs({
  options: {
    repeats: { type: 'string', default: '3' },
    seconds: { type: 'string', default: '30' },
    backend: { type: 'string', default: 'both' },
    output: {
      type: 'string',
      default: `artifacts/capacity/v${pkg.version.replace(/\.0$/, '')}.json`,
    },
    assemblyOnly: { type: 'boolean', default: false },
    partOnly: { type: 'boolean', default: false },
    limitsOnly: { type: 'boolean', default: false },
    tier: { type: 'string' },
    remote: { type: 'string' },
    limits: { type: 'boolean', default: true },
    'enforce-budgets': { type: 'boolean' },
  },
  allowNegative: true,
})
const repeats = Number(values.repeats),
  seconds = Number(values.seconds)
if (
  !Number.isSafeInteger(repeats) ||
  repeats < 1 ||
  repeats > 10 ||
  !Number.isFinite(seconds) ||
  seconds < 1 ||
  seconds > 120 ||
  !['both', 'webgpu', 'webgl2'].includes(values.backend)
)
  throw Error('性能参数无效')

const output = resolve(values.output)
const buildIndexSha256 = values.remote
  ? undefined
  : createHash('sha256')
      .update(await readFile('dist/index.html'))
      .digest('hex')
const matrix = [
  [6, 2],
  [32, 8],
  [96, 12],
]
const tiers = values.tier ? matrix.filter(([count]) => String(count) === values.tier) : matrix
if (!tiers.length || (values.partOnly && (values.assemblyOnly || values.limitsOnly)))
  throw Error('容量参数无效')
const historical = JSON.parse(await readFile('artifacts/release-performance.json', 'utf8'))
const partBytes = await readFile('examples/recess-case.json')
const assemblyBudget = {
  tiers: {
    6: { p95Ms: 90, pdfMs: 2000 },
    32: { p95Ms: 95, pdfMs: 3500 },
    96: { p95Ms: 140, pdfMs: 4000 },
  },
  common: { reopenMs: 1300, fpsMin: 54, peakMiB: 1228.8 },
}
if (
  values['enforce-budgets'] &&
  (values.limitsOnly || values.remote || repeats < 3 || (!values.assemblyOnly && seconds < 30))
)
  throw Error('性能门槛要求本机构建和至少三轮，零件样件每轮至少拖动 30 秒')
const temp = await mkdtemp(join(tmpdir(), 'solid-capacity-'))
const server = values.remote ? undefined : await preview({ preview: { host: '127.0.0.1', port: 0 } })
const url = values.remote ?? server.resolvedUrls.local[0]
const report = {
  status: 'running',
  version: pkg.version,
  buildIndexSha256,
  startedAt: new Date().toISOString(),
  platform: platform(),
  architecture: arch(),
  system: release(),
  cpu: cpus()[0].model,
  viewport: { width: 1400, height: 860 },
  repeats,
  dragSeconds: seconds,
  fixtureScales: tiers,
  host: values.remote ? 'external-test-release' : 'local-built-preview',
  baseline: {
    version: historical.version,
    source: 'artifacts/release-performance.json',
    budgets: { startupMs: 0.1, p95Ms: 0.1, fps: -0.1, peakMiB: 0.15 },
    runs: historical.backends,
  },
  runs: [],
}
const backendEnsured = (page, backend) =>
  page.locator('footer .backend').getByText(backend, { exact: true }).waitFor()
const ready = (page) => page.locator('footer').filter({ hasText: '就绪' }).waitFor()
const click = (root, name) => root.getByRole('button', { name, exact: true }).first().click()
const label = (root, name) => root.getByLabel(name, { exact: true })
const opened = (app, name) =>
  label(app, '装配名称').evaluate((input, expected) => input.value === expected, name)
const saved = (app) => app.getByText('已保存到本机', { exact: true }).waitFor()
function loadAssembly(app, model) {
  return label(app, '打开装配文件').setInputFiles({
    name: 'capacity.solid-assembly.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(model)),
  })
}
async function checkpoint() {
  await mkdir(dirname(output), { recursive: true })
  await writeFile(output + '.tmp', JSON.stringify(report, null, 2) + '\n')
  await rename(output + '.tmp', output)
}
async function pageFor(browser, backend) {
  const context = await browser.newContext({ viewport: report.viewport })
  await context.addInitScript((fallback) => {
    if (fallback) Object.defineProperty(navigator, 'gpu', { value: undefined })
    window.solidProjectionRequests = 0
    window.solidProjectionBounds = []
    const post = Worker.prototype.postMessage
    Worker.prototype.postMessage = function (data, ...rest) {
      if (data?.drawing || data?.assemblyDrawing) {
        window.solidProjectionRequests++
        this.addEventListener(
          'message',
          ({ data: response }) => {
            const drawing = response.drawing
            if (drawing)
              window.solidProjectionBounds.push({
                name: data.part?.name,
                min: drawing.min,
                max: drawing.max,
              })
          },
          { once: true },
        )
      }
      return post.call(this, data, ...rest)
    }
  }, backend === 'WebGL 2')
  const page = await context.newPage()
  page.setDefaultTimeout(20000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  return { context, page, errors }
}
async function partScenario(browser, backend) {
  const { context, page, errors } = await pageFor(browser, backend)
  try {
    const start = performance.now()
    await page.goto(url)
    await backendEnsured(page, backend)
    await ready(page)
    const startupMs = rounded(performance.now() - start)
    const startup = await page.evaluate(() => {
      const navigation = performance.getEntriesByType('navigation')[0]
      return {
        responseMs: navigation.responseEnd,
        domInteractiveMs: navigation.domInteractive,
        loadMs: navigation.loadEventEnd,
        assets: performance
          .getEntriesByType('resource')
          .filter(({ name }) => /\.(js|wasm)$/.test(name))
          .map((asset) => ({
            name: new URL(asset.name).pathname.split('/').at(-1),
            compressedBytes: asset.encodedBodySize,
            transferBytes: asset.transferSize,
            durationMs: asset.duration >= 0 ? Math.round(asset.duration) : null,
            completedMs: Math.round(asset.responseEnd),
          })),
      }
    })
    await page.locator('main > input[type=file]').setInputFiles({
      name: 'recess-case.json',
      mimeType: 'application/json',
      buffer: partBytes,
    })
    await page.waitForFunction(
      (name) => JSON.parse(localStorage.getItem('solid.v2'))?.name === name,
      JSON.parse(partBytes).name,
    )
    await ready(page)
    return await measureMemory(browser, async () => {
      await page.locator('.tree').getByText('四角沉孔柱', { exact: true }).dblclick()
      const editor = page.locator('.editor')
      const input = editor.locator('label').filter({ hasText: '沉孔直径' }).locator('input[type=number]')
      const stable = () => page.locator('footer').filter({ hasText: '编辑特征' }).waitFor()
      await stable()
      const samples = []
      for (let i = 0; i < 100; i++) {
        const start = performance.now()
        await input.fill(i % 2 ? '11' : '11.5')
        await stable()
        assert.ok(await editor.locator('.primary').isEnabled())
        samples.push(performance.now() - start)
      }
      await editor.locator('.primary').click()
      await ready(page)
      const fps = await orbit(page, page.locator('.viewport'), seconds)
      assert.deepEqual(errors, [])
      return {
        startupMs,
        startup,
        edits: samples.length,
        ...score(samples),
        fps,
      }
    })
  } finally {
    await context.close()
  }
}
async function openApp(page, backend) {
  await page.goto(url.replace(/\/?$/, '/') + '#assembly')
  const app = page.locator('.assembly-app')
  await app.locator('.assembly-backend').getByText(backend, { exact: true }).waitFor()
  await app.getByText('正在打开装配…', { exact: true }).waitFor({ state: 'hidden' })
  return app
}
async function assemblyScenario(browser, backend, count, sheets) {
  const { context, page, errors } = await pageFor(browser, backend)
  try {
    const app = await openApp(page, backend)
    const model = capacityAssembly(count, sheets)
    return await measureMemory(browser, async () => {
      const initial = performance.now()
      await loadAssembly(app, model)
      await page.waitForFunction(
        (name) => document.querySelector('[aria-label="装配名称"]')?.value === name,
        model.name,
      )
      await saved(app)
      const loadMs = rounded(performance.now() - initial)
      const mesh = app.getByLabel('装配规模')
      const triangles = (await mesh.count()) ? Number(await mesh.getAttribute('data-triangles')) : null
      if (triangles !== null) assert.ok(triangles > 0 && triangles <= 500000)
      await click(app, '选择子装配 滑动子装配')
      const props = app.getByRole('complementary', { name: '实例属性' })
      const x = label(props, '位置 X')
      const samples = []
      for (let i = 0; i < 16; i++) {
        const start = performance.now()
        await x.fill(i % 2 ? '10' : '6')
        await click(props, '应用位置')
        await saved(app)
        samples.push(performance.now() - start)
      }
      const reopen = performance.now()
      await page.reload()
      await app.locator('.assembly-backend').getByText(backend, { exact: true }).waitFor()
      await click(app, '选择子装配 滑动子装配')
      assert.equal(await x.inputValue(), '10')
      const reopenMs = rounded(performance.now() - reopen)
      const fps = await orbit(page, app.locator('.assembly-viewport'), 3, 'middle')
      const overviewStart = performance.now()
      await click(app, '装配工程图')
      const drawing = app.getByRole('dialog', {
        name: '装配工程图',
        exact: true,
      })
      const stage = drawing.locator('.drawing-stage')
      await stage.locator('svg[role="img"],[role="alert"]').waitFor({ timeout: 50000 })
      assert.deepEqual(await stage.getByRole('alert').allTextContents(), [])
      const overviewMs = rounded(performance.now() - overviewStart)
      const prior = await page.evaluate(() => window.solidProjectionRequests)
      const exportStart = performance.now()
      const failure = drawing.getByRole('status').filter({ hasText: /^第 \d+ 页 · / })
      const file = await Promise.race([
        Promise.all([
          page.waitForEvent('download', { timeout: 155000 }),
          click(drawing, '导出整套 PDF'),
        ]).then(([download]) => download),
        failure.waitFor({ timeout: 160000 }).then(async () => {
          throw Error(backend + ' · ' + count + ' 实例 PDF · ' + (await failure.innerText()))
        }),
      ])
      const pdfMs = rounded(performance.now() - exportStart)
      const projectionRequests = (await page.evaluate(() => window.solidProjectionRequests)) - prior
      if (triangles !== null) assert.equal(projectionRequests, 1 + Math.min(sheets - 1, 3))
      const pdf = await readFile(await file.path())
      assert.match(pdf.toString('latin1'), new RegExp('/Type /Pages /Count ' + sheets + '\\b'))
      assert.deepEqual(errors, [])
      return {
        instances: count,
        pages: sheets,
        triangles,
        assemblyBytes: Buffer.byteLength(JSON.stringify(model)),
        pdfBytes: pdf.length,
        loadMs,
        reopenMs,
        edits: samples.length,
        editSamplesMs: samples.map(rounded),
        ...score(samples),
        fps,
        overviewMs,
        pdfMs,
        projectionRequests,
      }
    })
  } catch (error) {
    const dialog = page.getByRole('dialog', {
      name: '装配工程图',
      exact: true,
    })
    console.error(
      backend + ' · ' + count + ' 实例 / ' + sheets + ' 页',
      await dialog.getByRole('status').allTextContents(),
      errors,
      await page.evaluate(() => window.solidProjectionBounds),
    )
    throw error
  } finally {
    await context.close()
  }
}

async function limits(browser, backend) {
  const { context, page } = await pageFor(browser, backend)
  try {
    const app = await openApp(page, backend)
    await click(app, '支座与轴套示例')
    await saved(app)
    const original = await label(app, '装配名称').inputValue()
    const reject = async (data, notice) => {
      await loadAssembly(app, data)
      await app.locator('.assembly-status').getByText(notice, { exact: true }).waitFor()
      assert.equal(await opened(app, original), true)
    }
    await reject(capacityAssembly(97, 2), '零件实例超过上限（97 / 96）')
    await reject(capacityAssembly(6, 13), '图页超过上限（13 / 12）')
    const input = label(app, '打开装配文件')
    const huge = join(temp, 'oversize.json')
    const file = await open(huge, 'w')
    try {
      await file.truncate(64 * 1024 ** 2 + 1)
    } finally {
      await file.close()
    }
    await input.setInputFiles(huge)
    await app
      .locator('.assembly-status')
      .getByText('无法打开装配 · 请选择 64 MB 以内的装配文件', { exact: true })
      .waitFor()
    const heavy = capacityAssembly(96, 2)
    heavy.revisions[0].part = JSON.parse(partBytes)
    heavy.instances = heavy.instances.map((item) => ({
      ...item,
      revisionId: heavy.revisions[0].id,
    }))
    await reject(heavy, '装配超过本机视口的网格上限（500,000 个三角面）')
    await page.reload()
    await saved(app)
    assert.equal(await opened(app, original), true)
    await click(app, '选择实例 导向轴')
    const props = app.getByRole('complementary', { name: '实例属性' })
    const z = label(props, '位置 Z')
    const moved = String(Number(await z.inputValue()) + 8)
    await z.fill(moved)
    await click(props, '应用位置')
    await saved(app)
    await page.reload()
    await click(app, '选择实例 导向轴')
    assert.equal(await z.inputValue(), moved)
    return {
      oversizeInstances: 97,
      oversizeSheets: 13,
      rejectedFileBytes: 64 * 1024 ** 2 + 1,
      triangleLimit: 500000,
      previousDocumentRestoredAndEditable: true,
    }
  } finally {
    await context.close()
  }
}
function comparison() {
  return report.baseline.runs.flatMap((baseline) => {
    const runs = report.runs.filter((run) => run.backend === baseline.backend && run.part)
    if (!runs.length) return []
    return [
      {
        backend: baseline.backend,
        metrics: Object.fromEntries(
          Object.entries(report.baseline.budgets).map(([key, budget]) => {
            const measured = score(runs.map((run) => run.part[key])).medianMs
            const change = measured / baseline[key] - 1
            return [
              key,
              {
                measured,
                v085: baseline[key],
                change: rounded(change),
                budget,
                withinBudget: budget < 0 ? change >= budget : change <= budget,
              },
            ]
          }),
        ),
      },
    ]
  })
}

function summary() {
  return [...new Set(report.runs.map((run) => run.backend))].map((backend) => {
    const runs = report.runs.filter((run) => run.backend === backend)
    return {
      backend,
      tiers: tiers.flatMap(([instances, pages], i) => {
        const samples = runs.flatMap((run) => run.assemblies[i] ?? [])
        if (!samples.length) return []
        const value = (field) => score(samples.map((sample) => sample[field])).medianMs
        return [
          {
            instances,
            pages,
            observations: samples.length,
            triangles: samples[0].triangles,
            assemblyBytes: samples[0].assemblyBytes,
            pdfBytes: samples[0].pdfBytes,
            loadMs: value('loadMs'),
            reopenMs: value('reopenMs'),
            editP95Ms: value('p95Ms'),
            fps: value('fps'),
            overviewMs: value('overviewMs'),
            pdfMs: value('pdfMs'),
            projectionRequests: value('projectionRequests'),
            peakMiB: Math.max(...samples.map((sample) => sample.peakMiB)),
          },
        ]
      }),
    }
  })
}

async function browserRun(run, work) {
  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    if (!run.chrome) {
      const cdp = await browser.newBrowserCDPSession()
      const { gpu } = await cdp.send('SystemInfo.getInfo')
      await cdp.detach()
      run.chrome = browser.version()
      run.gpu = gpu.devices
    }
    return await work(browser)
  } finally {
    await browser.close()
  }
}

try {
  await checkpoint()
  const backends =
    values.backend === 'both' ? ['WebGPU', 'WebGL 2'] : [values.backend === 'webgpu' ? 'WebGPU' : 'WebGL 2']
  for (let repeat = 1; repeat <= repeats; repeat++) {
    for (const backend of backends) {
      const run = { backend, repeat, assemblies: [] }
      report.runs.push(run)
      if (values.limitsOnly) {
        run.limits = await browserRun(run, (browser) => limits(browser, backend))
        continue
      }
      if (!values.assemblyOnly) {
        run.part = await browserRun(run, (browser) => partScenario(browser, backend))
        console.log(backend, repeat, '零件', run.part.startupMs, 'ms，P95', run.part.p95Ms, 'ms')
        await checkpoint()
      }
      if (values.partOnly) continue
      for (const [count, sheets] of tiers) {
        const measured = await browserRun(run, (browser) => assemblyScenario(browser, backend, count, sheets))
        run.assemblies.push(measured)
        console.log(backend, repeat, count + ' 实例 / ' + sheets + ' 页', measured.pdfMs, 'ms PDF')
        await checkpoint()
      }
      if (repeat === 1 && values.limits)
        run.limits = await browserRun(run, (browser) => limits(browser, backend))
      await checkpoint()
    }
  }
  report.comparison = comparison()
  report.summary = summary()
  const failedAssemblies = report.runs.flatMap(({ backend, repeat, assemblies }) =>
    assemblies.flatMap((sample) => {
      const maximums = {
        ...assemblyBudget.tiers[sample.instances],
        reopenMs: assemblyBudget.common.reopenMs,
        peakMiB: assemblyBudget.common.peakMiB,
      }
      const metrics = Object.entries(maximums)
        .filter(([metric, limit]) => !Number.isFinite(sample[metric]) || sample[metric] > limit)
        .map(([metric]) => metric)
      if (!Number.isFinite(sample.fps) || sample.fps < assemblyBudget.common.fpsMin) metrics.push('fps')
      return metrics.length ? [{ backend, repeat, instances: sample.instances, metrics }] : []
    }),
  )
  report.assemblyBudget = {
    ...assemblyBudget,
    failedObservations: failedAssemblies,
  }
  const failedParts = report.comparison.flatMap(({ backend, metrics }) =>
    Object.entries(metrics)
      .filter(([, metric]) => !metric.withinBudget)
      .map(([metric]) => `${backend} ${metric}`),
  )
  if (values['enforce-budgets'] && (failedParts.length || failedAssemblies.length))
    throw Error('超过 v0.96 候选预算，见报告中零件对照与装配超限观测')
  report.status = 'passed'
} catch (error) {
  report.status = 'failed'
  report.error = error.message
  throw error
} finally {
  report.finishedAt = new Date().toISOString()
  await checkpoint()
  await rm(temp, { force: true, recursive: true })
  if (server) await new Promise((done) => server.httpServer.close(done))
}
