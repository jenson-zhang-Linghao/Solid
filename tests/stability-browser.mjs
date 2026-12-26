import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { arch, cpus, platform, release } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { promisify } from 'node:util'
import { chromium } from 'playwright-core'
import { preview } from 'vite'

const task = process.argv[2] ?? 'workflows'
const evidence = task === 'step' && process.env.SOLID_WORKFLOW_EVIDENCE
const fixtures = evidence ? join(evidence, 'step-legacy') : process.env.SOLID_STEP_FIXTURES
const server = await preview({ preview: { host: '127.0.0.1', port: 0, open: false } })
const url = server.resolvedUrls.local[0]
const exec = promisify(execFile)
const runFreeCAD = (mode) =>
  exec(process.env.SOLID_FREECAD_PYTHON ?? 'python3', ['tests/step-freecad.py', mode, fixtures], {
    env: {
      ...process.env,
      PYTHONPATH: [process.env.SOLID_FREECAD_PYTHONPATH, process.env.PYTHONPATH].filter(Boolean).join(delimiter),
    },
    timeout: 90000,
  })
const comparative = task === 'candidate'
const measurements = []
const rounded = (n) => +n.toFixed(3)
const score = (times) => {
  const sorted = times.slice().sort((a, b) => a - b)
  return {
    medianMs: rounded(
      (sorted[Math.floor((times.length - 1) / 2)] + sorted[Math.floor(times.length / 2)]) / 2,
    ),
    p95Ms: rounded(sorted[Math.ceil(times.length * 0.95) - 1]),
  }
}
async function peakSampler(browser) {
  const cdp = await browser.newBrowserCDPSession()
  const { processInfo } = await cdp.send('SystemInfo.getProcessInfo')
  const ids = processInfo.filter((p) => ['renderer', 'GPU'].includes(p.type)).map((p) => p.id)
  await cdp.detach()
  let peakMiB = 0
  return {
    get peakMiB() {
      return rounded(peakMiB)
    },
    async sample() {
      const mib = platform() === 'win32' ? 1024 ** 2 : 1024
      const { stdout } =
        platform() === 'win32'
          ? await exec('powershell.exe', [
              '-NoProfile',
              '-NonInteractive',
              '-Command',
              'Get-Process -Id ' +
                ids.join(',') +
                ' -ErrorAction SilentlyContinue | ForEach-Object { $_.WorkingSet64 }',
            ])
          : await exec('ps', ['-p', ids.join(','), '-o', 'rss='])
      peakMiB = Math.max(
        peakMiB,
        stdout
          .trim()
          .split(/\s+/)
          .reduce((sum, n) => sum + Number(n), 0) / mib,
      )
    },
  }
}

async function candidateScenarios(page, browser, backend) {
  const app = page.locator('.assembly-app')
  const button = (name, root = app) => root.getByRole('button', { name, exact: true }).first()
  const click = (name, root) => button(name, root).click()
  const saved = () => app.getByText('已保存到本机', { exact: true }).waitFor()
  async function receive(name, root = app) {
    const [file] = await Promise.all([page.waitForEvent('download', { timeout: 90000 }), click(name, root)])
    return readFile(await file.path(), 'utf8')
  }
  const started = performance.now()
  await click('文件', page)
  await click('装配工作台', page)
  const backendReady = () =>
    app
      .locator('.assembly-backend')
      .filter({ hasText: new RegExp('^' + backend + '$') })
      .waitFor()
  await backendReady()
  const workspaceMs = rounded(performance.now() - started)
  await click('支座与轴套示例')
  await saved()
  const source = JSON.parse(await receive('导出装配'))
  await click('新建')
  const input = app.getByLabel('打开子装配文件', { exact: true })
  for (const name of ['外层定位组', '内层定位组']) {
    await input.setInputFiles({
      name: 'sample.solid-assembly.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ ...source, name })),
    })
    await click('选择子装配 ' + name)
    await saved()
  }
  const memory = await peakSampler(browser)
  await memory.sample()
  const timer = setInterval(() => memory.sample().catch(() => {}), 250)
  try {
    const props = app.getByRole('complementary', { name: '实例属性' })
    const times = []
    for (let i = 0; i < 16; i++) {
      const start = performance.now()
      await props.getByLabel('位置 X', { exact: true }).fill(i % 2 ? '114' : '110')
      await click('应用位置', props)
      await saved()
      times.push(performance.now() - start)
    }
    const assembly = JSON.parse(await receive('导出装配'))
    assert.equal(assembly.instances.length, 6)
    assert.equal(assembly.groups[1].parent, assembly.groups[0].id)
    assert.equal(assembly.groups[1].position[0], 114)
    const reopened = performance.now()
    await page.reload()
    await backendReady()
    await click('选择子装配 内层定位组')
    assert.equal(await props.getByLabel('位置 X', { exact: true }).inputValue(), '114')
    const reopenMs = rounded(performance.now() - reopened)
    await click('装配工程图')
    const drawing = app.getByRole('dialog', { name: '装配工程图', exact: true })
    const preview = async () => {
      const stage = drawing.locator('.drawing-stage')
      await stage.locator('svg[role="img"],[role="alert"]').waitFor({ timeout: 50000 })
      assert.deepEqual(await stage.getByRole('alert').allTextContents(), [])
    }
    const started = performance.now()
    await click('添加图页', drawing)
    await preview()
    const overviewMs = rounded(performance.now() - started)
    await click('添加图页', drawing)
    await drawing.getByLabel('图页来源').selectOption(String(assembly.instances[0].id))
    await preview()
    const exporting = performance.now()
    const pdf = await receive('导出整套 PDF', drawing)
    const pdfMs = rounded(performance.now() - exporting)
    assert.match(pdf, /\/Type \/Pages \/Count 2/)
    await memory.sample()
    return {
      assembly: { parts: 6, edits: times.length, workspaceMs, reopenMs, ...score(times) },
      drawings: { pages: 2, overviewMs, pdfMs },
      peakMiB: memory.peakMiB,
    }
  } finally {
    clearInterval(timer)
  }
}

async function run(fallback) {
  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    const page = await browser.newPage({ viewport: { width: 1400, height: 860 } })
    page.setDefaultTimeout(10000)
    if (fallback)
      await page.addInitScript(() => Object.defineProperty(navigator, 'gpu', { value: undefined }))
    const errors = []
    page.on('pageerror', (err) => errors.push(err.message))
    const t = (text) => page.getByText(text, { exact: true }).first()
    const click = (text) => t(text).click()
    const footer = page.locator('footer')
    const ready = () => footer.filter({ hasText: '就绪' }).waitFor()
    const tree = page.locator('.tree')
    const editor = page.locator('.editor')
    const upload = (name, buffer) =>
      page
        .locator('input[type=file]')
        .setInputFiles({ name, buffer, mimeType: name.endsWith('.json') ? 'application/json' : 'model/step' })
    const read = (name) => readFile(join('examples', name))
    const change = (label, value) =>
      editor.locator('label').filter({ hasText: label }).locator('input[type=number]').fill(String(value))
    const backend = fallback ? 'WebGL 2' : 'WebGPU'
    const started = performance.now()
    await page.goto(url)
    await t(backend).waitFor()
    await ready()
    const startupMs = performance.now() - started
    const state = () => page.evaluate(() => JSON.parse(localStorage.getItem('solid.v2')))
    const load = async (path) => {
      const raw = await read(path)
      const part = JSON.parse(raw)
      await upload(path, raw)
      await tree.getByText(part.name, { exact: true }).waitFor()
      await ready()
      return part
    }
    const inspect = async () => {
      const dialog = page.locator('.step-dialog')
      await dialog.locator('.step-data,.error').first().waitFor({ timeout: 60000 })
      assert.equal(await dialog.locator('.error').count(), 0, await dialog.innerText())
      const volume = Number.parseFloat(
        (await dialog.locator('.step-data b').nth(2).innerText()).replaceAll(',', ''),
      )
      assert.ok(Number.isFinite(volume) && volume > 0)
      return { body: await dialog.innerText(), volume }
    }

    if (task === 'workflows') {
      await load('recess-case.json')
      await click('草图')
      await page.locator('.ribbon').getByText('圆', { exact: true }).click()
      const sk = page.locator('.sk-editor')
      await sk.getByText('投影边线', { exact: true }).click()
      await sk.getByLabel('保持关联').check()
      const rims = sk.getByLabel('内孔圆边')
      await rims.selectOption('15/2/1/entry')
      await rims.selectOption('15/2/1/shoulder')
      await sk.getByText('完成草图', { exact: true }).click()
      await ready()
      const sourceSketch = (await state()).features.at(-1).sketch
      assert.deepEqual(
        sourceSketch.curves.map((c) => c.r),
        [5.5, 3],
      )
      await tree.getByText('四角沉孔柱', { exact: true }).dblclick()
      await change('沉孔直径', 12)
      await editor.locator('.primary').click()
      await ready()
      await page.reload()
      await ready()
      const savedSketch = (await state()).features.at(-1).sketch
      assert.deepEqual(
        savedSketch.curves.map((c) => c.r),
        [6, 3],
      )

      const support = {
        schemaVersion: 2,
        unit: 'mm',
        name: '分裂支撑验证',
        material: 0,
        features: [
          {
            id: 1,
            kind: 'box',
            name: '支撑基体',
            p: { plane: 1, x: 0, y: 0, w: 60, d: 40, h: 10, offset: 0 },
          },
          {
            id: 2,
            kind: 'cut',
            name: '横向浅槽',
            off: true,
            p: { plane: 1, x: 0, y: 0, w: 6, d: 60, h: 2, offset: 8 },
          },
          {
            id: 3,
            kind: 'sketch',
            name: '上表面草图',
            p: { plane: 1, offset: 0 },
            face: { owner: 1, sign: 1 },
            sketch: {
              next: 3,
              points: { 1: [0, 0] },
              curves: [{ type: 'circle', id: 2, a: 1, r: 2 }],
              rules: [],
            },
          },
        ],
      }
      await upload('support.json', Buffer.from(JSON.stringify(support)))
      await tree.getByText(support.name, { exact: true }).waitFor()
      await ready()
      await tree.getByText('横向浅槽', { exact: true }).click()
      await page.getByTitle('解除压缩', { exact: true }).click()
      const repair = page.getByRole('dialog', { name: '修复草图支撑面' })
      await repair.getByLabel('新的支撑面').selectOption('1/1/-1')
      await repair.getByText('应用并重建').click()
      await ready()
      await page.reload()
      await ready()
      assert.equal((await state()).features[2].face.sign, -1)
      assert.equal((await state()).features[1].off, false)
      console.log('内孔投影、支撑面修复、刷新重开通过')
    }

    if (task === 'save') {
      const initial = await load('plate.json')
      const saved = (height) =>
        page.waitForFunction(
          (value) => {
            try {
              return JSON.parse(localStorage.getItem('solid.v2'))?.features[1]?.p.h === value
            } catch {
              // The deliberately interrupted record is visible until recovery publishes it.
              return false
            }
          },
          height,
        )
      const editBase = () => tree.getByText('底板', { exact: true }).dblclick()
      async function editHeight(height) {
        await editBase()
        await change('高度', height)
        await editor.locator('.primary').click()
        await ready()
      }
      let previous = initial.features[1].p.h
      for (let i = 0; i < 20; i++) {
        const height = 11 + i
        await editHeight(height)
        await saved(height)
        await page.keyboard.press('Control+z')
        await saved(previous)
        await ready()
        await page.keyboard.press('Control+y')
        await saved(height)
        await ready()
        await page.reload()
        await ready()
        await tree.getByText(initial.name, { exact: true }).waitFor()
        assert.equal((await state()).features[1].p.h, height)
        previous = height
      }
      const good = await page.evaluate(() => {
        const original = Storage.prototype.setItem
        Storage.prototype.setItem = function (key, value) {
          if (key === 'solid.v2') throw new DOMException('test reached quota', 'QuotaExceededError')
          return original.call(this, key, value)
        }
        return localStorage.getItem('solid.v2')
      })
      await editHeight(31)
      await page.locator('.save-warning').waitFor()
      assert.equal(await page.evaluate(() => localStorage.getItem('solid.v2')), good)
      await page.reload()
      await ready()
      await page.evaluate(() => localStorage.setItem('solid.v2', '{写入中断'))
      await page.reload()
      await ready()
      await page.locator('.save-warning').waitFor()
      await tree.getByText(initial.name, { exact: true }).waitFor()
      await editBase()
      assert.equal(
        Number(await editor.locator('label').filter({ hasText: '高度' }).locator('input').inputValue()),
        previous,
      )
      await page.keyboard.press('Escape')
      assert.equal(await page.evaluate(() => localStorage.getItem('solid.v2')), '{写入中断')
      await page.locator('.save-warning').click()
      await saved(previous)
      console.log('20 轮真实撤销、重做和刷新，以及配额异常、损坏恢复和手动重试通过')
    }

    if (['step', 'step-export', 'step-external'].includes(task)) {
      assert.ok(fixtures, 'SOLID_STEP_FIXTURES is required')
      for (const name of task === 'step-external' ? [] : ['plate', 'flange', 'stepped-shaft']) {
        await load(name + '.json')
        await click('导出')
        await click('STEP 实体')
        console.log(name, (await inspect()).volume)
        const [download] = await Promise.all([page.waitForEvent('download'), click('下载 STEP')])
        await writeFile(join(fixtures, name + '.step'), await readFile(await download.path()))
        await click('关闭')
      }
      for (const name of task === 'step-export' ? [] : ['external-bracket', 'external-grid']) {
        const raw = await readFile(join(fixtures, name + '.step'))
        const start = performance.now()
        await upload(name + '.step', raw)
        const imported = await inspect()
        console.log(
          name,
          JSON.stringify({ bytes: raw.length, previewMs: performance.now() - start, ...imported }),
        )
        await click('导入为零件')
        await ready()
        await click('导出')
        await click('STEP 实体')
        assert.equal((await inspect()).volume, imported.volume)
        const [download] = await Promise.all([page.waitForEvent('download'), click('下载 STEP')])
        await writeFile(join(fixtures, name + '-roundtrip.step'), await readFile(await download.path()))
        await click('关闭')
      }
    }

    if (task === 'benchmark' || comparative) {
      await load('recess-case.json')
      const memory = await peakSampler(browser)
      await memory.sample()
      const timer = setInterval(() => memory.sample().catch(() => {}), 250)
      try {
        await tree.getByText('四角沉孔柱', { exact: true }).dblclick()
        const previewReady = () => footer.filter({ hasText: '编辑特征' }).waitFor()
        await previewReady()
        const scores = []
        for (let i = 0; i < 100; i++) {
          const time = performance.now()
          await change('沉孔直径', i % 2 === 0 ? 11.5 : 11)
          await previewReady()
          assert.ok(await editor.locator('.primary').isEnabled())
          scores.push(performance.now() - time)
        }
        await editor.locator('.primary').click()
        await ready()
        const viewport = page.locator('.viewport')
        const box = await viewport.boundingBox()
        const x = box.x + box.width / 2,
          y = box.y + box.height / 2
        await page.mouse.move(x, y)
        await page.mouse.down()
        const fps = await viewport.evaluate(
          (el, [x, y]) =>
            new Promise((resolve) => {
              let frames = 0
              const start = performance.now()
              function frame(now) {
                const seconds = (now - start) / 1000
                if (seconds >= 30) return resolve(frames / seconds)
                el.dispatchEvent(
                  new PointerEvent('pointermove', {
                    bubbles: true,
                    clientX: x + Math.cos(frames / 12) * 80,
                    clientY: y + Math.sin(frames / 12) * 50,
                  }),
                )
                frames++
                requestAnimationFrame(frame)
              }
              requestAnimationFrame(frame)
            }),
          [x, y],
        )
        await page.mouse.up()
        const data = {
          backend,
          chrome: browser.version(),
          arch: arch(),
          platform: platform(),
          os: release(),
          cpu: cpus()[0].model,
          startupMs: rounded(startupMs),
          edits: scores.length,
          ...score(scores),
          fps: rounded(fps),
          peakMiB: memory.peakMiB,
        }
        assert.ok(data.peakMiB > 0 && data.fps > 0)
        console.log(JSON.stringify(data))
        if (comparative) {
          clearInterval(timer)
          const scenarios = await candidateScenarios(page, browser, backend)
          measurements.push({ ...data, scenarios })
          console.log(JSON.stringify({ backend, scenarios }))
        }
      } finally {
        clearInterval(timer)
      }
    }
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
}
try {
  if (evidence) {
    await mkdir(fixtures, { recursive: true })
    await runFreeCAD('prepare')
  }
  await run(false)
  if (evidence) {
    const { stdout } = await runFreeCAD('verify')
    const result = JSON.parse(stdout)
    assert.equal(Object.keys(result.samples).length, 7)
    const output = join(fixtures, 'readback.json')
    await writeFile(output, JSON.stringify({ status: 'passed', ...result }, null, 2) + '\n')
    console.log('旧版 STEP 含外部样件往返，FreeCAD 独立回读 7 份通过，报告 ' + output)
  }
  if (task === 'benchmark' || comparative) await run(true)
  if (comparative) {
    const previous = [
      { backend: 'WebGPU', startupMs: 432, medianMs: 179, p95Ms: 180, fps: 60, peakMiB: 1379 },
      { backend: 'WebGL 2', startupMs: 418, medianMs: 179, p95Ms: 180, fps: 60, peakMiB: 1429 },
    ]
    const result = {
      version: JSON.parse(await readFile(new URL('../package.json', import.meta.url))).version,
      recordedAt: new Date().toISOString(),
      procedure: '沉孔电器盒 100 次编辑及 30 秒拖动，另测 6 实例装配和两页 PDF',
      baseline: { quantitative: 'docs/v0.30.md', functional: 'docs/v0.73.md#v071--回归基线', previous },
      backends: measurements.map((run, i) => ({
        ...run,
        change: Object.fromEntries(
          ['startupMs', 'medianMs', 'p95Ms', 'fps', 'peakMiB'].map((key) => [
            key,
            rounded(run[key] - previous[i][key]),
          ]),
        ),
      })),
    }
    const output = process.argv[3] ?? 'artifacts/release-performance.json'
    await mkdir(dirname(output), { recursive: true })
    await writeFile(output, JSON.stringify(result, null, 2) + '\n')
    console.log('性能复测报告 ' + output)
  }
} finally {
  await server.close()
}
