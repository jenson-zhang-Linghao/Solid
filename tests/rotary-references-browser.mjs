import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import { preview } from 'vite'

const cylinder = {
  id: 1,
  name: '圆柱基体',
  kind: 'circle',
  p: { plane: 1, x: 0, y: 0, r: 20, offset: 0, h: 16 },
}
const tool = {
  id: 2,
  name: '第一缺口工具',
  kind: 'box',
  newBody: true,
  p: { plane: 1, x: 20, y: 0, w: 10, d: 9, offset: -1, h: 18 },
}
const cut = {
  id: 3,
  name: '第一缺口',
  kind: 'bodyBoolean',
  targetBody: 1,
  toolBody: 2,
  p: { mode: 2, keep: 2 },
}
const secondTool = { ...tool, id: 4, name: '第二缺口工具', p: { ...tool.p, x: -20 } }
const secondCut = { ...cut, id: 5, name: '第二缺口', toolBody: 4 }
const single = [cylinder, tool, cut]
const double = [...single, secondTool, secondCut]
const arc = {
  owner: 1,
  a: 1,
  b: 0,
  arc: { surface: { owner: 1, kind: 'cylinder', role: 'wall' }, cap: 1, side: 1, open: true, angle: 3141593 },
}
const originalEdge = 'arc:1/cylinder/wall#1,1,1@3141593'
const part = (name, features) => ({ schemaVersion: 2, unit: 'mm', name, material: 0, features })
const sketch = {
  id: 6,
  name: '圆弧草图',
  kind: 'sketch',
  p: { plane: 1, offset: 0 },
  sketch: {
    next: 5,
    points: { 1: [19.487, 4.5], 2: [19.487, -4.5], 3: [-20, 0] },
    rules: [],
    curves: [{ id: 4, type: 'arc', a: 1, b: 2, via: 3, construction: true, sourceEdge: arc }],
  },
}
const round = { id: 7, kind: 'edgeRound', name: '圆弧圆角', p: { r: 1.25 }, edges: [arc] }
const sheet = {
  title: '圆弧标注',
  number: 'REF87',
  revision: 'A',
  author: '',
  paper: 'A3',
  scale: '1:1',
  sectionY: 0,
  hidden: true,
  annotations: [{ edge: originalEdge, view: 'top', kind: 'diameter', plus: 0, minus: 0, offset: [16, 13] }],
}
const draft = {
  id: 2,
  name: '圆锥拔模',
  kind: 'draft',
  p: { plane: 1, angle: 6 },
  face: { owner: 1, sign: 1 },
}
const assembly = {
  kind: 'solid-assembly',
  schemaVersion: 2,
  unit: 'mm',
  name: '轴配合修复样件',
  next: 4,
  groups: [],
  pages: [],
  revisions: [
    { id: 'cone', family: 'cone', number: 'C-1', revision: 'B', part: part('圆锥', [cylinder, draft]) },
    {
      id: 'pin',
      family: 'pin',
      number: 'C-2',
      revision: 'A',
      part: part('圆柱销', [{ ...cylinder, p: { ...cylinder.p, r: 6 } }]),
    },
  ],
  instances: [
    {
      id: 1,
      revisionId: 'cone',
      configuration: '默认',
      name: '圆锥',
      fixed: true,
      hidden: false,
      position: [0, 0, 0],
      rotation: [0, 0, 0, 1],
    },
    {
      id: 2,
      revisionId: 'pin',
      configuration: '默认',
      name: '圆柱销',
      fixed: false,
      hidden: false,
      position: [28, 0, 24],
      rotation: [0, 0, 0, 1],
    },
  ],
  mates: [
    {
      id: 3,
      kind: 'concentric',
      opposite: false,
      a: { instance: 1, ref: 'face-axis:1/cylinder/wall' },
      b: { instance: 2, ref: 'face-axis:1/cylinder/wall' },
    },
  ],
}
const channel = process.env.SOLID_BROWSER_CHANNEL ?? 'chrome'
const server = await preview({ preview: { host: '127.0.0.1', port: 0 } })
let browser
try {
  browser = await chromium.launch({ channel })
  const page = await browser.newPage({ viewport: { width: 1480, height: 980 } })
  const webgl = process.env.SOLID_WEBGL2 === '1'
  const backend = webgl ? 'WebGL 2' : 'WebGPU'
  if (webgl) await page.addInitScript(() => Object.defineProperty(navigator, 'gpu', { value: undefined }))
  page.setDefaultTimeout(18000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const click = (text, root = page) => root.getByRole('button', { name: text, exact: true }).first().click()
  const ready = () => page.locator('footer').filter({ hasText: '就绪' }).waitFor()
  const file = (name, doc) => ({
    name,
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(doc)),
  })
  const upload = (doc) => page.locator('main > input[type=file]').setInputFiles(file('rotary.json', doc))
  const storage = () => page.evaluate(() => JSON.parse(localStorage.getItem('solid.v2')))
  const dialog = (name) => page.getByRole('dialog', { name, exact: true })
  const options = (control, prefix) =>
    control.locator('option').evaluateAll(
      (options, prefix) =>
        options
          .filter((option) => !option.disabled)
          .map((option) => option.value)
          .filter((key) => key.startsWith(prefix)),
      prefix,
    )
  const matchesTopArc = 'arc:1/cylinder/wall#1,1,1@'

  await page.goto(server.resolvedUrls.local[0])
  await page.locator('footer .backend').filter({ hasText: backend }).waitFor()
  await ready()
  await upload(part('圆弧草图修复', [...double, sketch]))
  const sketchRepair = dialog('修复投影关联')
  await sketchRepair.waitFor()
  const source = sketchRepair.getByLabel('圆弧 4 的投影源边')
  const replacements = await options(source, matchesTopArc)
  assert.equal(replacements.length, 2)
  await source.selectOption(replacements[0])
  await click('修复并重建', sketchRepair)
  await sketchRepair.waitFor({ state: 'hidden' })
  await ready()
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('solid.v2')).name === '圆弧草图修复')
  const savedSketch = (await storage()).features.at(-1).sketch
  assert.equal(savedSketch.curves[0].id, 4)
  assert.notEqual(savedSketch.curves[0].sourceEdge.arc.angle, arc.arc.angle)
  await page.reload()
  await ready()
  assert.deepEqual((await storage()).features.at(-1).sketch, savedSketch)

  const shifted = { ...secondTool, p: { ...secondTool.p, y: 12 } }
  await upload(part('圆弧圆角修复', [...single, shifted, secondCut, round]))
  const tree = page.locator('.tree')
  await tree.getByText('圆弧圆角修复', { exact: true }).waitFor()
  await ready()
  await tree.getByText(secondTool.name, { exact: true }).dblclick()
  const editor = page.locator('.editor')
  await editor.getByLabel('垂直位置').fill('0')
  await click('修复圆角或倒角引用', editor)
  const finishRepair = dialog('修复圆角或倒角引用')
  await finishRepair.waitFor()
  const finishEdge = finishRepair.getByLabel('重选目标边 1')
  await finishEdge.selectOption((await options(finishEdge, matchesTopArc))[0])
  await click('应用并重建', finishRepair)
  await finishRepair.waitFor({ state: 'hidden' })
  await ready()
  await page.waitForFunction(
    () => JSON.parse(localStorage.getItem('solid.v2')).features.find((f) => f.id === 4)?.p.y === 0,
  )
  const repaired = (await storage()).features.at(-1).edges
  assert.notEqual(repaired[0].arc.angle, arc.arc.angle)
  await page.reload()
  await ready()
  assert.deepEqual((await storage()).features.at(-1).edges, repaired)

  await upload(part('圆弧精确交换', [...single, round]))
  await page.locator('.tree').getByText('圆弧精确交换', { exact: true }).waitFor()
  await ready()
  await click('导出')
  await click('STEP 实体')
  const step = page.locator('.step-dialog')
  await step.locator('.step-data, .error').first().waitFor({ timeout: 60000 })
  assert.equal(await step.locator('.error').count(), 0, await step.innerText())
  const [stepFile] = await Promise.all([page.waitForEvent('download'), click('下载 STEP', step)])
  assert.match(await readFile(await stepFile.path(), 'utf8'), /MANIFOLD_SOLID_BREP/)
  await click('关闭', step)

  await upload({ ...part('圆弧标注修复', double), drawing: sheet })
  await page.locator('.tree').getByText('圆弧标注修复', { exact: true }).waitFor()
  await ready()
  await click('导出')
  await click('工程图 PDF')
  const drawing = dialog('二维工程图')
  await click('定位失联标注（1）', drawing)
  const annotation = drawing.getByLabel('孔径 1 重选圆边')
  assert.equal(await annotation.inputValue(), '')
  const replacement = (await options(annotation, matchesTopArc))[0]
  await annotation.selectOption(replacement)
  await drawing.getByRole('img', { name: '工程图纸预览' }).getByText('Ø40', { exact: true }).waitFor()
  const [pdf] = await Promise.all([page.waitForEvent('download'), click('下载 PDF', drawing)])
  assert.match(await readFile(await pdf.path(), 'latin1'), /^%PDF-/)
  await click('保存图纸', drawing)
  await page.waitForFunction(
    (replacement) =>
      JSON.parse(localStorage.getItem('solid.v2')).drawing?.annotations[0]?.edge === replacement,
    replacement,
  )
  await page.reload()
  await ready()
  assert.equal((await storage()).drawing.annotations[0].edge, replacement)

  await page.goto(server.resolvedUrls.local[0] + '#assembly')
  const app = page.locator('.assembly-app')
  await app.getByText(backend, { exact: true }).first().waitFor()
  await app.getByLabel('打开装配文件').setInputFiles(file('cone.solid-assembly.json', assembly))
  const missing = app.getByText('引用失联 · 待修复', { exact: true })
  await missing.waitFor()
  await app.getByTitle('编辑配合 3').click()
  const mate = app.getByRole('dialog', { name: '编辑配合', exact: true })
  assert.equal(await mate.getByLabel('引用 A').inputValue(), '')
  assert.equal(await mate.getByLabel('引用 B').inputValue(), 'face-axis:1/cylinder/wall')
  await mate.getByLabel('引用 A').selectOption('face-axis:2/cone/wall')
  await click('应用配合', mate)
  await mate.waitFor({ state: 'hidden' })
  await app.getByText('已保存到本机', { exact: true }).waitFor()
  await page.reload()
  await app.getByTitle('编辑配合 3').click()
  assert.equal(await mate.getByLabel('引用 A').inputValue(), 'face-axis:2/cone/wall')
  assert.equal(await missing.count(), 0)
  assert.deepEqual(errors, [])
  console.log('圆弧草图、圆角与 STEP、圆弧标注 PDF、圆柱圆锥轴配合修复及重开通过')
} finally {
  await browser?.close()
  await server.close()
}
