import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import { preview } from 'vite'

const server = await preview({ preview: { host: '127.0.0.1', port: 0 } })
const browser = await chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage({ viewport: { width: 1480, height: 960 } })
  page.setDefaultTimeout(16000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const editor = page.locator('.editor')
  const select = (name, root = page) => root.getByRole('button', { name, exact: true }).first()
  const click = (name, root) => select(name, root).click()
  const ready = () => page.locator('footer').filter({ hasText: '就绪' }).waitFor()
  const persisted = () => page.evaluate(() => JSON.parse(localStorage.getItem('solid.v2')))
  const edit = (name) => page.locator('.tree').getByText(name, { exact: true }).dblclick()
  const fill = (label, value) => editor.getByLabel(label, { exact: true }).fill(String(value))
  async function accept() {
    await click('确定', editor)
    await ready()
    await page.getByTitle('已保存到本机').waitFor()
  }
  const openFile = (name, buffer) =>
    page.locator('main > input[type=file]').setInputFiles({
      name,
      buffer,
      mimeType: name.endsWith('.json') ? 'application/json' : 'application/octet-stream',
    })
  async function load(name) {
    const data = await readFile(new URL('../examples/' + name, import.meta.url))
    await openFile(name, data)
    await page.locator('.tree').getByText(JSON.parse(data).name, { exact: true }).waitFor()
    await ready()
  }
  async function download(name, parent) {
    const [file] = await Promise.all([page.waitForEvent('download', { timeout: 75000 }), click(name, parent)])
    return readFile(await file.path())
  }
  const step = page.locator('.step-dialog')
  async function stepVolume(solids) {
    await step.locator('.step-data, .error').first().waitFor({ timeout: 85000 })
    assert.equal(await step.locator('.error').count(), 0, await step.innerText())
    assert.equal(+(await step.locator('.step-data b').first().innerText()), solids)
    return Number.parseFloat((await step.locator('.step-data b').nth(2).innerText()).replaceAll(',', ''))
  }
  async function stepRoundtrip(solids) {
    await click('导出')
    await click('STEP 实体')
    const volume = await stepVolume(solids)
    const bytes = await download('下载 STEP', step)
    assert.match(bytes.toString(), /MANIFOLD_SOLID_BREP/)
    await click('关闭', step)
    await openFile('candidate-roundtrip.step', bytes)
    const reread = await stepVolume(solids)
    assert.ok(Math.abs(volume - reread) < 0.01)
    await click('关闭', step)
    console.log('STEP 封闭实体', solids, '回读体积', reread, 'mm³')
  }

  await page.goto(server.resolvedUrls.local[0])
  await ready()
  await load('parting-shell.json')
  await edit('分型面双向拔模')
  assert.ok(await editor.getByLabel('沿分型面向两端拔模').isChecked())
  await fill('分型面比例', 0.46)
  await accept()
  await edit('样条加强筋')
  assert.equal(await editor.getByLabel('加强筋路径方式').inputValue(), 'spline')
  await page.keyboard.press('Escape')
  await edit('孔口周向圆角')
  await fill('圆周对侧半径（mm）', 1.05)
  await accept()
  assert.equal((await persisted()).features.at(-1).circlePeakRadius, 1.05)
  await stepRoundtrip(1)

  await load('hollow-paths.json')
  await edit('样条空心扫描')
  assert.equal(await editor.getByLabel('空间路径方式').inputValue(), 'spline')
  await fill('管壁厚度（mm，0 为实心）', 1.5)
  await accept()
  await edit('双引导空心放样')
  assert.match(await editor.getByLabel('第二引导线点 XYZ（mm）').inputValue(), /-8, 0, 0/)
  await page.keyboard.press('Escape')
  await stepRoundtrip(2)
  await page.reload()
  await ready()
  assert.equal((await persisted()).features.at(-1).spaceSweep.wall, 1.5)

  await load('perforated-flange.json')
  await edit('基体法兰')
  await fill('板厚（mm）', 3)
  await accept()
  await edit('折弯法兰')
  await fill('折弯角（°）', 60)
  await accept()
  const sheet = page.getByRole('dialog', { name: '展开钣金', exact: true })
  async function flat() {
    await click('制造')
    await page.getByTitle('展开钣金', { exact: true }).first().click()
  }
  await flat()
  await sheet.getByRole('img', { name: '钣金展开预览' }).waitFor()
  assert.equal(await sheet.locator('svg circle').count(), 2)
  const dxf = await download('下载展开 DXF', sheet)
  const text = dxf.toString()
  assert.match(text, /\$INSUNITS\r\n70\r\n4/)
  assert.match(text, /\r\nBEND_UP\r\n100\r\nAcDbLine/)
  const circles = [
    ...text.matchAll(
      /0\r\nCIRCLE\r\n5\r\n[^\r]+\r\n100\r\nAcDbEntity\r\n8\r\nCUT\r\n100\r\nAcDbCircle\r\n10\r\n([^\r]+)\r\n20\r\n([^\r]+)\r\n30\r\n0\r\n40\r\n([^\r]+)/g,
    ),
  ]
  assert.deepEqual(
    circles.map((match) => +match[3]),
    [2.5, 3],
  )
  assert.deepEqual(
    circles.map((match) => +match[2]),
    [22, 38],
  )
  assert.ok(Math.abs(+circles[1][1] - (45 + (Math.PI / 3) * (4 + 0.42 * 3) + 12)) < 1e-6)
  await sheet.getByLabel('包含折弯线').uncheck()
  const cuttingOnly = await download('下载展开 DXF', sheet)
  assert.doesNotMatch(cuttingOnly.toString(), /\r\nBEND_UP\r\n100\r\nAcDbLine/)
  assert.equal((cuttingOnly.toString().match(/\r\nCIRCLE\r\n/g) ?? []).length, 2)
  await click('关闭', sheet)
  await page.reload()
  await ready()
  await flat()
  assert.equal(await sheet.locator('svg circle').count(), 2)
  await click('关闭', sheet)
  await page.getByTitle('钣金圆孔', { exact: true }).first().click()
  await editor.getByLabel('孔所在直法兰').selectOption('1')
  await fill('距直段起点（mm）', 29)
  await fill('距板宽中心（mm）', -8)
  await accept()
  await flat()
  assert.equal(await sheet.locator('svg circle').count(), 3)
  assert.deepEqual(errors, [])
  console.log('带孔钣金的板厚、角度、展开孔位、毫米 DXF 与重开通过')
} finally {
  await browser.close()
  await new Promise((resolve) => server.httpServer.close(resolve))
}
