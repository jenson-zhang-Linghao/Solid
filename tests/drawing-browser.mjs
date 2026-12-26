import { readFile, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { preview } from 'vite'

const server = await preview({ preview: { host: '127.0.0.1', port: 0 } })
const browser = await chromium.launch({ channel: 'chrome' })
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
page.setDefaultTimeout(12000)
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
const click = (name, root = page) => root.getByRole('button', { name, exact: true }).first().click()
const viewportReady = () => page.locator('footer').filter({ hasText: '就绪' }).waitFor()
const state = () => page.evaluate(() => JSON.parse(localStorage.getItem('solid.v2')))
const upload = (name, buffer) =>
  page.locator('input[type=file]').setInputFiles({
    name,
    mimeType: name.endsWith('.dxf') ? 'application/dxf' : 'application/json',
    buffer,
  })
const load = async (part) => {
  await upload(part.name + '.json', Buffer.from(JSON.stringify(part)))
  await page.waitForFunction((name) => JSON.parse(localStorage.getItem('solid.v2'))?.name === name, part.name)
  await viewportReady()
}
async function download(name, root) {
  const [file] = await Promise.all([page.waitForEvent('download'), click(name, root)])
  return await readFile(await file.path(), 'utf8')
}
async function inspect() {
  await click('评估')
  await click('精确测量')
  const dialog = page.getByRole('dialog', { name: '精确测量' })
  await dialog.locator('.step-data,.error').first().waitFor({ timeout: 45000 })
  assert.equal(await dialog.locator('.error').count(), 0, await dialog.innerText())
  return dialog
}
async function measure(dialog, a, b) {
  await dialog.getByLabel('面 A', { exact: true }).selectOption(String(a))
  await dialog.getByLabel('面 B', { exact: true }).selectOption(String(b))
  await click('计算面间测量', dialog)
  await dialog
    .locator('.measure-result,.engineering-measure p[role=status]:not(:text("正在计算…"))')
    .first()
    .waitFor()
  const result = await dialog.locator('.measure-result').allTextContents()
  assert.equal(result.length, 1, await dialog.innerText())
  return result[0]
}
async function drawing() {
  await click('导出')
  await click('工程图 PDF')
  const dialog = page.getByRole('dialog', { name: '二维工程图' })
  await dialog.locator('svg[role=img],.error').first().waitFor({ timeout: 45000 })
  assert.equal(await dialog.locator('.error').count(), 0, await dialog.innerText())
  return dialog
}
const projection = (dialog, view) =>
  dialog
    .getByRole('img')
    .locator(`polyline[data-view="${view}"]`)
    .evaluateAll((nodes) => nodes.map((n) => n.getAttribute('points')))
const box = {
  schemaVersion: 2,
  unit: 'mm',
  name: '测量校验块',
  material: 0,
  features: [
    { id: 1, kind: 'box', name: '标准块', p: { plane: 1, x: 0, y: 0, w: 20, d: 30, h: 10, offset: 0 } },
  ],
}
try {
  await page.goto(server.resolvedUrls.local[0])
  await viewportReady()
  await load(box)
  let dialog = await inspect()
  const mass = await dialog.locator('details').innerText()
  assert.match(mass, /16\.2 g/)
  assert.match(mass, /0 \/ 0 \/ 5 mm/)
  const inertia = await dialog.getByRole('table', { name: '惯性张量' }).getByRole('cell').allTextContents()
  assert.deepEqual(
    [0, 4, 8].map((i) => Number(inertia[i].replaceAll(',', ''))),
    [1350, 675, 1755],
  )
  const values = []
  for (let face = 2; face <= 6; face++) values.push(await measure(dialog, 1, face))
  assert.ok(
    values.some((value) => /最小距离 (10|20|30) mm.*面间夹角 0°/.test(value)),
    values,
  )
  assert.ok(
    values.some((value) => /最小距离 0 mm.*面间夹角 90°/.test(value)),
    values,
  )
  await click('关闭', dialog)
  console.log('校验长方体质量、质心、惯性张量、相邻与相对平面的距离和夹角')

  await load({ ...box, name: 'DXF 测试件', features: [] })
  await upload('dxf-hole-plate.dxf', await readFile('examples/dxf-hole-plate.dxf'))
  await click('拉伸凸台', page.locator('.sk-actions'))
  await click('确定', page.locator('.editor'))
  await viewportReady()
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('solid.v2'))?.features.length === 2)
  const dxfPart = await state()
  const imported = dxfPart.features[0]
  assert.equal(imported.sketch.curves.find((c) => c.type === 'circle').r, 8)
  await page.locator('.tree').getByText(imported.name, { exact: true }).click()
  await click('导出')
  const dx = await download('草图 DXF', page)
  assert.match(dx, /\$INSUNITS\r\n70\r\n4/)
  assert.match(dx, /CIRCLE\r\n[\s\S]*40\r\n8/)
  assert.equal(dx.match(/\r\nLINE\r\n/g)?.length, 4)
  console.log('DXF 毫米轮廓与圆孔导入、拉伸和原尺寸导出通过')

  const flange = JSON.parse(await readFile('examples/flange.json', 'utf8'))
  await load(flange)
  dialog = await inspect()
  const cylinders = await dialog
    .getByLabel('面 A', { exact: true })
    .locator('option')
    .evaluateAll((nodes) => nodes.filter((n) => n.textContent.includes('圆柱面')).map((n) => Number(n.value)))
  assert.ok(cylinders.length > 2)
  let axis = false
  for (let i = 1; i < cylinders.length && !axis; i++) {
    const result = await measure(dialog, cylinders[0], cylinders[i])
    axis = /圆柱轴距 (?!0 mm)\d/.test(result)
  }
  assert.ok(axis, '应能测量两个不同位置的孔轴')
  await click('关闭', dialog)

  dialog = await drawing()
  const svg = dialog.getByRole('img', { name: '工程图纸预览' })
  assert.ok((await svg.locator('polyline').count()) > 45, await dialog.innerText())
  for (const label of ['主视图', '俯视图', '右视图', '剖视 A–A'])
    await svg.getByText(label, { exact: true }).waitFor()
  const center = '4/2/0/entry'
  await dialog.getByLabel('关联圆边', { exact: true }).selectOption(center)
  await click('添加孔径', dialog)
  await click('添加中心线', dialog)
  await dialog.getByLabel('上偏差（mm）').fill('0.02')
  await dialog.getByLabel('下偏差量（mm）').fill('0.02')
  await svg.getByText('Ø32 ±0.02', { exact: true }).waitFor()
  await dialog.getByLabel('图号', { exact: true }).fill('FL-001')
  await dialog.getByLabel('出图比例').selectOption('1:2')
  const views = ['front', 'top', 'right', 'section']
  const before = await Promise.all(views.map((view) => projection(dialog, view)))
  assert.ok(before.every((paths) => paths.length > 0))
  const boundingSize = (paths, axis) => {
    const values = paths.flatMap((path) => path.split(' ').map((point) => +point.split(',')[axis]))
    return Math.max(...values) - Math.min(...values)
  }
  for (let i = 0; i < views.length; i++) {
    assert.ok(Math.abs(boundingSize(before[i], 0) - 50) < 0.02, views[i] + ' width at 1:2')
    assert.ok(Math.abs(boundingSize(before[i], 1) - (views[i] === 'top' ? 50 : 6)) < 0.02,
      views[i] + ' height at 1:2')
  }
  const pdf = await download('下载 PDF', dialog)
  if (process.env.SOLID_DRAWING_PDF) await writeFile(process.env.SOLID_DRAWING_PDF, pdf)
  assert.match(pdf, /^%PDF-1\.7/)
  assert.match(pdf, /\/MediaBox \[0 0 841\.88976 595\.27559\]/)
  assert.match(pdf, /\/PrintScaling \/None/)
  assert.match(pdf, /\/ImageMask true/)
  assert.match(pdf, /<d8333220b1302e3032> Tj/)
  await click('保存图纸', dialog)
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('solid.v2'))?.drawing?.number === 'FL-001')
  await page.reload()
  await viewportReady()
  dialog = await drawing()
  assert.equal(await dialog.getByLabel('图号', { exact: true }).inputValue(), 'FL-001')
  await click('关闭', dialog)

  await page.locator('.tree').getByText('中心通孔', { exact: true }).dblclick()
  const editor = page.locator('.editor')
  await editor.getByText('孔径', { exact: false }).first().waitFor()
  await editor
    .locator('label')
    .filter({ hasText: '孔径' })
    .filter({ has: page.locator('input[type=number]') })
    .first()
    .locator('input[type=number]')
    .fill('38')
  await click('确定', editor)
  await page.waitForFunction(
    () => JSON.parse(localStorage.getItem('solid.v2'))?.features.find((f) => f.id === 4).p.diameter === 38,
  )
  await viewportReady()
  dialog = await drawing()
  await dialog.getByText('Ø38 ±0.02', { exact: true }).waitFor()
  const after = await Promise.all(views.map((view) => projection(dialog, view)))
  for (let i = 0; i < views.length; i++) assert.notDeepEqual(before[i], after[i], views[i])
  await click('关闭', dialog)

  const updated = await state()
  await load({
    ...updated,
    name: '法兰标注重选测试',
    features: updated.features.map((f) => (f.id === 4 ? { ...f, off: true } : f)),
  })
  dialog = await drawing()
  await dialog.getByText('标注 1 已失联，请重选圆边。', { exact: true }).waitFor()
  await click('定位失联标注（2）', dialog)
  assert.ok(await dialog.getByLabel('孔径 1 重选圆边').evaluate((el) => el === document.activeElement))
  assert.equal(await dialog.getByRole('button', { name: '下载 PDF' }).isDisabled(), true)
  for (const label of ['孔径 1 重选圆边', '中心线 2 重选圆边']) {
    const select = dialog.getByLabel(label)
    const next = await select.locator('option').nth(1).getAttribute('value')
    await select.selectOption(next)
  }
  assert.equal(await dialog.getByRole('button', { name: '下载 PDF' }).isEnabled(), true)
  console.log('法兰三视图、剖视、孔轴距、关联孔径、公差、存档、失联修复和按比例 PDF 通过')
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  await new Promise((resolve) => server.httpServer.close(resolve))
}
