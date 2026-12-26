import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { preview } from 'vite'

const output = process.argv[2] ?? 'artifacts/sheet-cut-readback'
const server = await preview({ preview: { host: '127.0.0.1', port: 0 } })
let browser
try {
  browser = await chromium.launch({ channel: 'chrome' })
  const page = await browser.newPage({ viewport: { width: 1500, height: 960 } })
  const fallback = process.env.SOLID_WEBGL2 === '1'
  if (fallback) await page.addInitScript(() => Object.defineProperty(navigator, 'gpu', { value: undefined }))
  page.setDefaultTimeout(20000)
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  const editor = page.locator('.editor')
  const control = (label) => editor.getByLabel(label, { exact: true })
  const click = (name, root = page) => root.getByRole('button', { name, exact: true }).first().click()
  const ready = () => page.locator('footer').filter({ hasText: '就绪' }).waitFor()
  const edit = (name) => page.locator('.tree').getByText(name, { exact: true }).dblclick()
  const sheet = page.getByRole('dialog', { name: '展开钣金', exact: true })
  const figure = sheet.getByRole('img', { name: '钣金展开预览' })
  async function accept() {
    await click('确定', editor)
    await editor.waitFor({ state: 'hidden' })
    await ready()
    await page.getByTitle('已保存到本机').waitFor()
  }
  async function set(label, value) {
    await control(label).fill(String(value))
  }
  async function flat() {
    await click('制造')
    await page.getByTitle('展开钣金', { exact: true }).first().click()
    await figure.waitFor()
  }
  async function exportDxf(filename) {
    const [file] = await Promise.all([page.waitForEvent('download'), click('下载展开 DXF', sheet)])
    await file.saveAs(join(output, filename))
    const raw = await readFile(await file.path(), 'utf8')
    assert.match(raw, /\$INSUNITS\r\n70\r\n4/)
    assert.equal((raw.match(/\r\n42\r\n1\r\n/g) ?? []).length, 2)
    return raw
  }
  await mkdir(output, { recursive: true })
  await page.goto(server.resolvedUrls.local[0])
  await ready()
  await page
    .locator('footer')
    .getByText(fallback ? 'WebGL 2' : 'WebGPU', { exact: true })
    .waitFor()
  const source = await readFile(new URL('../examples/flange-cuts.json', import.meta.url))
  const model = JSON.parse(source)
  const open = (buffer) =>
    page.locator('main > input[type=file]').setInputFiles({
      name: 'flange-cuts.json',
      mimeType: 'application/json',
      buffer,
    })
  // Create both features through the toolbar, using the fixture geometry for the
  // final export and a separate initial document to cover normal entry points.
  const initial = { ...model, name: '钣金切口入口验证', features: model.features.slice(0, 3) }
  await open(Buffer.from(JSON.stringify(initial)))
  await page.locator('.tree').getByText(initial.name, { exact: true }).waitFor()
  await ready()
  await click('制造')
  await page.getByTitle('钣金长圆孔', { exact: true }).first().click()
  await set('距板宽中心（mm）', 11)
  await set('长圆孔总长（mm）', 13)
  await set('长圆孔转角（°）', 25)
  await accept()
  await page.getByTitle('钣金闭合切口', { exact: true }).first().click()
  await set('距板宽中心（mm）', -9)
  await control('切口顶点 XY（mm）').fill('-4 -5\n4 -5\n2 -1\n4 3\n0 5\n-4 3')
  await accept()
  await flat()
  assert.equal(await figure.locator('path[data-cut]').count(), 2)
  await click('关闭', sheet)

  await open(source)
  await page.locator('.tree').getByText(model.name, { exact: true }).waitFor()
  await ready()
  await flat()
  assert.equal(await figure.locator('path[data-cut]').count(), 2)
  const before = await figure.locator('path[data-cut="4"]').getAttribute('d')
  await exportDxf('original.dxf')
  await click('关闭', sheet)
  await edit('基体法兰')
  await set('板厚（mm）', 3)
  await set('K 因子', 0.36)
  await accept()
  await edit('第一折弯')
  await set('折弯角（°）', 62)
  await accept()
  await edit('第二折弯')
  await set('折弯角（°）', -45)
  await accept()

  await edit('第一法兰长圆孔')
  await set('距直段起点（mm）', 1)
  await editor
    .getByText(/第一法兰长圆孔.*折弯区与板边/)
    .first()
    .waitFor()
  await set('距直段起点（mm）', 14)
  await set('长圆孔转角（°）', -30)
  await accept()
  await edit('末端闭合切口')
  await control('切口所在直法兰').selectOption('3')
  await set('距直段起点（mm）', 14)
  await set('距板宽中心（mm）', 11)
  await editor
    .getByText(/末端闭合切口.*相交.*第一法兰长圆孔/)
    .first()
    .waitFor()
  await control('切口所在直法兰').selectOption('5')
  await set('距直段起点（mm）', 15)
  await set('距板宽中心（mm）', -10)
  await accept()
  await page.reload()
  await ready()
  await flat()
  assert.notEqual(await figure.locator('path[data-cut="4"]').getAttribute('d'), before)
  assert.equal(await figure.locator('circle').count(), 1)
  const revised = await exportDxf('revised.dxf')
  assert.match(revised, /\r\nBEND_UP\r\n100\r\nAcDbLine/)
  assert.match(revised, /\r\nBEND_DOWN\r\n100\r\nAcDbLine/)
  await sheet.getByLabel('包含折弯线').uncheck()
  const cutOnly = await exportDxf('cut-only.dxf')
  assert.doesNotMatch(cutOnly, /\r\nAcDbLine\r\n/)
  if (process.env.SOLID_WORKFLOW_EVIDENCE) {
    await click('关闭', sheet)
    await click('文件')
    const [project] = await Promise.all([page.waitForEvent('download'), click('下载工程文件')])
    await project.saveAs(join(output, 'sheet-cut.solid.json'))
  }
  assert.deepEqual(errors, [])
  console.log('直法兰切口创建、板厚/K 因子/折弯角/位置重建、折弯区及重叠定位、保存重开通过')
  if (process.env.SOLID_VERIFY_SHEET === '1') {
    execFileSync(process.env.SOLID_DXF_PYTHON ?? 'python3', ['tests/sheet-cuts-readback.py', output], {
      stdio: 'inherit',
      env: { ...process.env, PYTHONPATH: process.env.SOLID_DXF_PYTHONPATH ?? process.env.PYTHONPATH },
    })
  }
} finally {
  await browser?.close()
  await new Promise((done) => server.httpServer.close(done))
}
