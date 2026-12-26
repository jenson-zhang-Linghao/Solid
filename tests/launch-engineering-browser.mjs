import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { delimiter, join } from 'node:path'
import { chromium } from 'playwright-core'
import { preview } from 'vite'

const output = process.argv[2] ?? 'artifacts/launch-engineering'
const server = await preview({ preview: { host: '127.0.0.1', port: 0 } })
let browser
try {
  browser = await chromium.launch({ channel: 'chrome' })
  const page = await browser.newPage({ viewport: { width: 1480, height: 960 } })
  const fallback = process.env.SOLID_WEBGL2 === '1'
  if (fallback) await page.addInitScript(() => Object.defineProperty(navigator, 'gpu', { value: undefined }))
  page.setDefaultTimeout(22000)
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  const editor = page.locator('.editor')
  const step = page.locator('.step-dialog')
  const click = (name, root = page) => root.getByRole('button', { name, exact: true }).first().click()
  const ready = () => page.locator('footer').filter({ hasText: '就绪' }).waitFor()
  const edit = (name) => page.locator('.tree').getByText(name, { exact: true }).dblclick()
  const state = () => page.evaluate(() => JSON.parse(localStorage.getItem('solid.v2')))
  const upload = (name, buffer) =>
    page.locator('main > input[type=file]').setInputFiles({
      name,
      buffer,
      mimeType: name.endsWith('.step') ? 'model/step' : 'application/json',
    })
  async function load(name) {
    const data = await readFile(new URL('../examples/' + name, import.meta.url))
    await upload(name, data)
    await page.locator('.tree').getByText(JSON.parse(data).name, { exact: true }).waitFor()
    await ready()
  }
  async function change(label, value) {
    await editor.getByLabel(label).fill(String(value))
    await click('确定', editor)
    await editor.waitFor({ state: 'hidden' })
    await ready()
    await page.getByTitle('已保存到本机').waitFor()
  }
  async function readVolume(solids) {
    await step.locator('.step-data, .error').first().waitFor({ timeout: 85000 })
    assert.equal(await step.locator('.error').count(), 0, await step.innerText())
    assert.equal(+(await step.locator('.step-data b').first().innerText()), solids)
    return Number.parseFloat((await step.locator('.step-data b').nth(2).innerText()).replaceAll(',', ''))
  }
  const records = []
  async function exchange(name, solids, verify) {
    await click('导出')
    await click('STEP 实体')
    const volume = await readVolume(solids)
    const [file] = await Promise.all([page.waitForEvent('download'), click('下载 STEP', step)])
    const bytes = await readFile(await file.path())
    const data = bytes.toString()
    verify(data)
    await file.saveAs(join(output, name))
    await click('关闭', step)
    if (process.env.SOLID_WORKFLOW_EVIDENCE) {
      await click('文件')
      const [project] = await Promise.all([page.waitForEvent('download'), click('下载工程文件')])
      await project.saveAs(join(output, name.replace(/\.step$/, '.solid.json')))
    }
    await upload(name, bytes)
    assert.ok(Math.abs((await readVolume(solids)) - volume) < 0.002)
    await click('关闭', step)
    records.push({ file: name, solids, volume })
    console.log(name + ' · ' + solids + ' 个封闭实体 · ' + volume + ' mm³ · 参数重建及浏览器回读通过')
  }

  await mkdir(output, { recursive: true })
  await page.goto(server.resolvedUrls.local[0])
  await page
    .locator('footer .backend')
    .filter({ hasText: fallback ? 'WebGL 2' : 'WebGPU' })
    .waitFor()
  await ready()

  await load('launch-finishing.json')
  await edit('圆柱毛坯')
  await change('半径', 21)
  await page.reload()
  await ready()
  const finished = await state()
  assert.equal(finished.features[0].p.r, 21)
  assert.equal(finished.features.find((f) => f.id === 6).edges.length, 3)
  await exchange('fillets.step', 2, (file) => {
    assert.match(file, /TOROIDAL_SURFACE/)
    assert.match(file, /SPHERICAL_SURFACE/)
  })

  await load('launch-spatial.json')
  await edit('非共面样条扫描切除')
  assert.equal(await editor.getByLabel('沿空间路径切除', { exact: true }).isChecked(), true)
  await change('截面直径', 6.4)
  await page.reload()
  await ready()
  assert.equal((await state()).features[1].p.diameter, 6.4)
  await exchange('spatial.step', 2, (file) => assert.ok((file.match(/PLANE\(/g) ?? []).length > 200))

  await load('launch-ribs.json')
  await edit('分型面双向拔模')
  await change('分型面比例', 0.48)
  await page.reload()
  await ready()
  assert.equal((await state()).features[1].sideDraft.neutral, 0.48)
  await exchange('junction-ribs.step', 1, (file) => assert.match(file, /MANIFOLD_SOLID_BREP/))
  assert.deepEqual(errors, [])
  await writeFile(join(output, 'exports.json'), JSON.stringify({ status: 'passed', records }, null, 2) + '\n')
  if (process.env.SOLID_VERIFY_LAUNCH === '1') {
    execFileSync(
      process.env.SOLID_FREECAD_PYTHON ?? 'python3',
      ['tests/launch-engineering-freecad.py', output],
      {
        stdio: 'inherit',
        env: {
          ...process.env,
          PYTHONPATH: [process.env.SOLID_FREECAD_PYTHONPATH, process.env.PYTHONPATH]
            .filter(Boolean)
            .join(delimiter),
        },
      },
    )
  }
} finally {
  await browser?.close()
  await new Promise((done) => server.httpServer.close(done))
}
