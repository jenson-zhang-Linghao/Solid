import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import { preview } from 'vite'

const server = await preview({ preview: { host: '127.0.0.1', port: 0 } })
const browser = await chromium.launch({ channel: 'chrome' })
const page = await browser.newPage({ viewport: { width: 1580, height: 980 } })
page.setDefaultTimeout(12000)
const errors = []
const rejectedSteps = []
page.on('pageerror', (e) => errors.push(e.message))
const btn = (name, root = page) => root.getByRole('button', { name, exact: true }).first()
const click = (name, root) => btn(name, root).click()
const ready = () => page.locator('footer').filter({ hasText: '就绪' }).waitFor()
const editor = page.locator('.editor')
const toPart = (name, features) => ({ schemaVersion: 2, unit: 'mm', name, material: 0, features })
const box = {
  id: 1,
  kind: 'box',
  name: '矩形坯料',
  p: { plane: 1, x: 0, y: 0, offset: 0, w: 80, d: 62, h: 32 },
}
const face = { owner: 1, sign: 1 }
const tool = (name) => page.getByTitle(name, { exact: true }).first().click()
async function load(name, features) {
  await page.locator('input[type=file]').setInputFiles({
    name: 'advanced.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(toPart(name, features))),
  })
  await page.locator('.tree').getByText(name, { exact: true }).waitFor()
  await ready()
}
async function accept() {
  await click('确定', editor)
  await ready()
  await page.getByTitle('已保存到本机').waitFor()
}
async function edit(name) {
  await page.locator('.tree').getByText(name, { exact: true }).dblclick()
}
async function checkStep() {
  await click('导出')
  await click('STEP 实体')
  const panel = page.locator('.step-dialog')
  await panel.locator('.step-data,.error').first().waitFor({ timeout: 45000 })
  if (await panel.locator('.error').count()) {
    rejectedSteps.push(await panel.innerText())
    console.error(rejectedSteps.at(-1))
    await click('关闭', panel)
    return
  }
  const [file] = await Promise.all([page.waitForEvent('download'), click('下载 STEP', panel)])
  assert.match(await readFile(await file.path(), 'utf8'), /MANIFOLD_SOLID_BREP/)
  await click('关闭', panel)
}
const rectangle = {
  next: 9,
  points: { 1: [-3, -2], 2: [3, -2], 3: [3, 2], 4: [-3, 2] },
  curves: [
    { id: 5, type: 'line', a: 1, b: 2 },
    { id: 6, type: 'line', a: 2, b: 3 },
    { id: 7, type: 'line', a: 3, b: 4 },
    { id: 8, type: 'line', a: 4, b: 1 },
  ],
  rules: [],
}
const sketch = (id, offset) => ({
  id,
  kind: 'sketch',
  name: '闭合截面 ' + id,
  p: { plane: 1, offset },
  sketch: rectangle,
})
try {
  await page.goto(server.resolvedUrls.local[0])
  await ready()
  await load('孔口与边链', [
    box,
    {
      id: 2,
      kind: 'drill',
      name: '中心贯通孔',
      face,
      through: true,
      p: { plane: 1, x: 0, y: 0, form: 1, diameter: 15, head: 18, depth: 3, h: 6 },
    },
    {
      id: 3,
      kind: 'edgeBevel',
      name: '内孔倒角',
      p: { c: 1 },
      edges: [{ owner: 2, a: 2, b: 0, hole: { member: 0, rim: 'entry' } }],
    },
    {
      id: 4,
      kind: 'edgeRound',
      name: '边链圆角',
      p: { r: 1.4 },
      edges: [
        { owner: 1, a: 1, b: 2 },
        { owner: 1, a: 1, b: 3 },
        { owner: 1, a: 2, b: 3 },
      ],
    },
  ])
  await checkStep()
  await load('沿边渐变圆角', [
    box,
    { id: 2, kind: 'edgeRound', name: '测试圆角', p: { r: 1.25 }, edges: [{ owner: 1, a: 1, b: 2 }] },
  ])
  await edit('测试圆角')
  await editor.getByText('沿边改变半径', { exact: true }).click()
  await editor.getByLabel('末端圆角半径（mm）').fill('3.5')
  await accept()
  await checkStep()
  console.log('内孔倒角、共顶点圆角与变半径圆角 STEP 回读通过')

  const shell = { id: 2, kind: 'shell', name: '外壳', p: { plane: 1, wall: 2 }, face }
  const post = {
    id: 3,
    kind: 'mountPost',
    name: '四角柱',
    baseId: 2,
    through: true,
    rootRadius: 1.4,
    p: { layout: 4, x: 12, y: 12, diameter: 12, bore: 5, h: 14, depth: 10 },
  }
  await load('四角柱和折线路径筋', [box, shell, post])
  await click('特征')
  await tool('路径加强筋')
  await editor.getByLabel('连接安装柱', { exact: true }).selectOption('3')
  await editor.getByLabel('相对内底中心的路径点 UV（mm）').fill('-10,-4\n-4,3')
  await editor.getByLabel('筋根圆角（mm）').fill('0.6')
  await accept()
  await checkStep()

  await load('组合拔模和逐面抽壳', [
    box,
    {
      id: 2,
      kind: 'draft',
      name: '分型拔模',
      face,
      p: { plane: 1, angle: 3 },
      sideDraft: { angles: [4, 0, -2, 6], neutral: 0.5 },
    },
    {
      id: 3,
      kind: 'edgeRound',
      name: '拔模后斜边圆角',
      p: { r: 0.6 },
      edges: [{ owner: 2, a: 1, b: 2, segment: ['2/p1', '2/p4'] }],
    },
  ])
  await tool('抽壳')
  await editor.getByText('独立侧壁厚度与相邻开口', { exact: true }).click()
  await editor.getByLabel('U+ 壁厚（mm）', { exact: true }).fill('3')
  await editor.getByText('打开 U− 侧', { exact: true }).click()
  await accept()
  await checkStep()
  console.log('四角柱连接、柱根圆角和逐面拔模抽壳 STEP 回读通过')

  await load('三维变截面扫描', [sketch(1, 0)])
  await tool('空间扫描')
  await editor.getByLabel('扫描截面', { exact: true }).selectOption('1')
  await editor.getByLabel('路径点 XYZ（mm）', { exact: true }).fill('0,0,0\n0,0,30\n36,0,30\n36,26,30')
  await editor.getByText('末端比例', { exact: false }).locator('input').fill('1.35')
  await accept()
  await checkStep()

  await load('引导线与零曲率的放样', [sketch(1, 0), sketch(2, 24)])
  await tool('引导线放样')
  await editor.getByText('起点条件', { exact: false }).locator('select').selectOption('2')
  await editor.getByText('终点条件', { exact: false }).locator('select').selectOption('1')
  await editor.getByText('指定引导线', { exact: true }).click()
  await editor.getByLabel('引导线点 XYZ（mm）').fill('3,0,0\n3,0,3\n10,0,12\n3,0,21\n3,0,24')
  await accept()
  await checkStep()
  await page.reload()
  await ready()
  await page.locator('.tree').getByText('引导线放样1', { exact: false }).first().waitFor()
  console.log('三维自定义截面扫描、非直线引导放样、端部条件、存档与 STEP 回读通过')
  assert.deepEqual(errors, [])
  assert.deepEqual(rejectedSteps, [])
} catch (e) {
  console.error((await page.locator('body').innerText()).slice(-2300))
  throw e
} finally {
  await browser.close()
  await new Promise((resolve) => server.httpServer.close(resolve))
}
