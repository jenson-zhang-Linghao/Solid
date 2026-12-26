import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { preview } from 'vite'

const output = process.argv[2] ? resolve(process.argv[2]) : undefined
const server = await preview({ preview: { host: '127.0.0.1', port: 0 } })
let browser
try {
  browser = await chromium.launch({ channel: 'chrome' })
  const page = await browser.newPage({ viewport: { width: 1480, height: 980 } })
  const fallback = process.env.SOLID_WEBGL2 === '1'
  if (fallback) await page.addInitScript(() => Object.defineProperty(navigator, 'gpu', { value: undefined }))
  page.setDefaultTimeout(22000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const app = page.locator('.assembly-app')
  const tree = app.getByRole('complementary', { name: '装配结构' })
  const properties = app.getByRole('complementary', { name: '实例属性' })
  const dialog = app.getByRole('dialog', { name: '装配工程图', exact: true })
  const pages = dialog.getByLabel('图页', { exact: true })
  const button = (name, root = dialog) => root.getByRole('button', { name, exact: true }).first()
  const click = (name, root) => button(name, root).click()
  const field = (name) => dialog.getByLabel(name, { exact: true })
  const saved = () => app.getByText('已保存到本机', { exact: true }).waitFor()
  const instance = (name) => click('选择实例 ' + name, tree)
  const upload = (name, data) => ({
    name,
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(data)),
  })
  async function download(label, root = dialog) {
    const [result] = await Promise.all([page.waitForEvent('download'), click(label, root)])
    return result
  }
  const assembly = async () =>
    JSON.parse(await readFile(await (await download('导出装配', app)).path(), 'utf8'))
  const scene = dialog.getByRole('img', { name: '工程图纸预览' })
  const issue = (message) => dialog.locator('.drawing-issues').getByText(message)
  const label = (id) => scene.locator('text[data-annotation="' + id + '"]')
  async function text(name, value) {
    const input = field(name)
    await input.fill(String(value))
    await input.press('Tab')
    await saved()
  }
  async function expectLabel(id, value) {
    await label(id)
      .and(scene.getByText(value, { exact: true }))
      .waitFor({ state: 'attached' })
  }
  async function add(kind, view, a, b) {
    await field('标注类型').selectOption(kind)
    await field('标注视图').selectOption(view)
    await field('尺寸引用 A').selectOption(a)
    if (b) await field('尺寸引用 B').selectOption(b)
    await click('添加' + { angle: '角度', radius: '半径', linear: '线性' }[kind] + '标注')
    await saved()
  }
  async function addPage(title, paper, scale, source) {
    await click('添加图页')
    if (source) await field('图页来源').selectOption(String(source))
    await text('图纸名称', title)
    await field('纸张').selectOption(paper)
    await field('出图比例').selectOption(scale)
    await scene.locator('polyline[data-view=front]').first().waitFor({ state: 'attached', timeout: 50000 })
    return pages.inputValue()
  }

  await page.goto(server.resolvedUrls.local[0] + '#assembly')
  await app
    .locator('.assembly-backend')
    .getByText(fallback ? 'WebGL 2' : 'WebGPU', { exact: true })
    .waitFor()
  await click('支座与轴套示例', app)
  await saved()
  const sample = await assembly()
  const [supportA, bushA] = sample.revisions
  const supportB = structuredClone(supportA)
  Object.assign(supportB, { id: 'fixture-b', revision: 'B' })
  Object.assign(supportB.part.features[0].p, { w: 84, h: 18 })
  const bushB = structuredClone(bushA)
  Object.assign(bushB, { id: 'bushing-b', revision: 'B' })
  bushB.part.features[0].p.r = 15.5
  bushB.part.features[1].id = 3
  bushB.part.features[1].p.diameter = 16.6
  const marker = (revision, id) => ({
    id: 'marker-' + revision.toLowerCase(),
    family: 'marker',
    number: 'ASM-104',
    revision,
    part: {
      ...supportA.part,
      name: '斜装定位块',
      features: [
        { id, kind: 'box', name: '定位块', p: { plane: 1, x: 0, y: 0, offset: 0, w: 16, d: 9, h: 8 } },
      ],
    },
  })
  const fixture = {
    ...sample,
    name: '关联出图夹具',
    next: 9,
    mates: [],
    revisions: [supportA, supportB, bushA, bushB, marker('A', 1), marker('B', 3)],
    instances: [
      { ...sample.instances[0], parent: 7 },
      { ...sample.instances[1], parent: 8, position: [0, 0, 18] },
      {
        id: 3,
        revisionId: 'marker-a',
        name: '斜装定位块',
        configuration: '默认',
        fixed: false,
        hidden: false,
        parent: 8,
        position: [27, 18, 18],
        rotation: [0, 0, Math.sin((16 * Math.PI) / 180), Math.cos((16 * Math.PI) / 180)],
      },
    ],
    groups: [
      { id: 7, name: '测绘总成', hidden: false, position: [0, 0, 0], rotation: [0, 0, 0, 1] },
      { id: 8, parent: 7, name: '定位支路', hidden: false, position: [0, 0, 0], rotation: [0, 0, 0, 1] },
    ],
  }
  await app.getByLabel('打开装配文件').setInputFiles(upload('drawing-assembly.json', fixture))
  await page.waitForFunction(
    () => document.querySelector('[aria-label="装配名称"]')?.value === '关联出图夹具',
  )
  await saved()
  await click('装配工程图', app)
  const total = await addPage('ASSEMBLY-910', 'A3', '1:2')
  await add('linear', 'front', '1:1/2/3')
  await expectLabel(1, '76')
  await add('angle', 'top', '1:1/2/-3', '3:1/2/-3')
  await expectLabel(2, '32°')
  await field('标注补角').check()
  await expectLabel(2, '148°')
  await field('标注补角').uncheck()
  const beforeMove = await label(2).getAttribute('x')
  await text('角度标注 2 位置 X', -18)
  await text('角度标注 2 位置 Y', -17)
  assert.notEqual(await label(2).getAttribute('x'), beforeMove)

  const plate = await addPage('BASE-910', 'A3', '1:1', 1)
  await add('linear', 'front', '1/2/3')
  await expectLabel(1, '76')
  const bush = await addPage('BUSH-910', 'A4', '2:1', 2)
  await add('radius', 'top', '2/2/0/entry')
  await expectLabel(1, 'R8.1')
  await add('radius', 'top', '1/2/0')
  await expectLabel(2, 'R14.8')
  await text('半径标注 1 位置 X', -18)
  await text('半径标注 1 位置 Y', -16)
  await text('半径标注 2 位置 X', 29)
  await text('半径标注 2 位置 Y', -19)
  await click('关闭装配工程图')

  for (const [name, revision] of [
    ['定位支座', 'fixture-b'],
    ['斜装定位块', 'marker-b'],
    ['轴套', 'bushing-b'],
  ]) {
    await instance(name)
    await properties.getByLabel('零件修订').selectOption(revision)
    await saved()
  }
  await click('装配工程图', app)
  await pages.selectOption(total)
  await expectLabel(1, '84')
  await issue('标注 2 引用 B 已失联，请重选直边。').waitFor()
  await click('定位失联尺寸（1）')
  const angleRepair = field('角度标注 2 重选引用 B')
  assert.equal(await angleRepair.evaluate((control) => control === document.activeElement), true)
  await angleRepair.selectOption('3:3/2/-3')
  await expectLabel(2, '32°')
  assert.equal(await field('角度标注 2 位置 X').inputValue(), '-18')

  await pages.selectOption(plate)
  await expectLabel(1, '84')
  await pages.selectOption(bush)
  await expectLabel(2, 'R15.5')
  await issue('标注 1 引用 A 已失联，请重选圆边。').waitFor()
  await click('导出整套 PDF')
  await dialog.getByText(/第 3 页 .*标注 1 引用 A 已失联/).waitFor({ timeout: 50000 })
  await field('半径标注 1 重选引用 A').selectOption('3/2/0/entry')
  await expectLabel(1, 'R8.3')
  await click('上移')
  assert.deepEqual(await pages.locator('option').evaluateAll((all) => all.map((option) => option.value)), [
    total,
    bush,
    plate,
  ])
  console.log('总装与零件详图换版更新 76 → 84 mm、R14.8 → R15.5，32° 角度和 R8.3 孔半径失联重选通过')

  await text('半径标注 1 位置 X', 300)
  await issue('标注 1 超出绘图区，请调整标注位置。').waitFor()
  await click('导出整套 PDF')
  await dialog.getByText(/第 2 页 .*标注 1 超出绘图区/).waitFor({ timeout: 50000 })
  await text('半径标注 1 位置 X', -18)
  await pages.selectOption(total)
  await field('出图比例').selectOption('5:1')
  await issue('视图超出图框，请减小比例或改用 A3。').waitFor()
  await click('导出整套 PDF')
  await dialog.getByText(/第 1 页 .*视图超出图框/).waitFor({ timeout: 50000 })
  await field('出图比例').selectOption('1:2')
  await expectLabel(1, '84')
  const pdf = await download('导出整套 PDF')
  if (output) {
    await mkdir(dirname(output), { recursive: true })
    await pdf.saveAs(output)
  }
  await dialog.getByText('已生成 3 页 PDF', { exact: true }).waitFor()
  await click('关闭装配工程图')
  const savedAssembly = await download('导出装配', app)
  const persisted = JSON.parse(await readFile(await savedAssembly.path(), 'utf8'))
  if (output && process.env.SOLID_WORKFLOW_EVIDENCE)
    await savedAssembly.saveAs(join(dirname(output), 'assembly-drawings.solid-assembly.json'))
  assert.deepEqual(
    persisted.pages.map(({ id }) => String(id)),
    [total, bush, plate],
  )
  assert.equal(persisted.pages[0].sheet.annotations[1].b.instance, 3)
  assert.equal(persisted.pages[0].sheet.annotations[1].b.edge, '3/2/-3')
  assert.deepEqual(persisted.pages[0].sheet.annotations[1].offset, [-18, -17])
  assert.equal(persisted.pages[1].sheet.annotations[0].a.edge, '3/2/0/entry')
  await saved()
  await page.reload()
  await click('装配工程图', app)
  await pages.selectOption(total)
  await expectLabel(2, '32°')
  await pages.selectOption(bush)
  await expectLabel(1, 'R8.3')
  assert.equal(await field('半径标注 1 位置 X').inputValue(), '-18')
  assert.deepEqual(errors, [])
  console.log('标注位置、修复引用和重排页序保存重开一致，越界标注、过大比例与失联引用均报告页码并阻止导出')
} finally {
  await browser?.close()
  await new Promise((done, fail) => server.httpServer.close((error) => (error ? fail(error) : done())))
}
