import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { preview } from 'vite'
const server = await preview({ preview: { host: '127.0.0.1', port: 0 } })
const browser = await chromium.launch({ channel: 'chrome' })
const page = await browser.newPage({ viewport: { width: 1480, height: 940 } })
page.setDefaultTimeout(14000)
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
const click = (text, root = page) => root.getByRole('button', { name: text, exact: true }).first().click()
const data = () => page.evaluate(() => JSON.parse(localStorage.getItem('solid.v2')))
const ready = () => page.locator('footer').filter({ hasText: '就绪' }).waitFor()
const upload = (doc) =>
  page.locator('main > input[type=file]').setInputFiles({
    name: 'part.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(doc)),
  })
const sample = {
  schemaVersion: 2,
  unit: 'mm',
  name: '分割板验收',
  material: 0,
  features: [
    { id: 1, kind: 'base', name: '底板', p: { w: 80, d: 50, h: 12 } },
    {
      id: 2,
      kind: 'box',
      name: '分割工具',
      newBody: true,
      p: { plane: 1, x: 0, y: 0, w: 12, d: 70, offset: -1, h: 25 },
    },
    { id: 3, kind: 'bodyBoolean', name: '分割', targetBody: 1, toolBody: 2, p: { mode: 2, keep: 2 } },
    {
      id: 4,
      kind: 'sketch',
      name: '原支撑草图',
      p: { plane: 1, offset: 0 },
      face: { owner: 1, sign: 1 },
      sketch: { next: 1, points: {}, rules: [], curves: [] },
    },
  ],
  appearance: {
    photo: {
      name: '银铝',
      color: '#c7d1df',
      rough: 39,
      metal: 82,
      light: -35,
      keyPower: 100,
      fillPower: 100,
      exposure: 0,
      shadow: 62,
      background: 0,
    },
    ratio: 0,
    size: 1024,
    camera: { angle: [0, Math.PI / 2, 0], target: [0, 6, 0], span: 95, zoom: 1 },
    materials: [
      {
        id: 1,
        name: '原表面材质',
        nodes: [{ id: 1, kind: 'color', color: '#ff350e' }],
        output: { color: 1 },
      },
    ],
    faces: [{ face: '1/surface/1/1', material: 1 }],
  },
}
try {
  await page.goto(server.resolvedUrls.local[0])
  await ready()
  await upload(sample)
  const repair = page.getByRole('dialog', { name: '修复草图支撑面' })
  await repair.waitFor()
  const target = repair.getByRole('combobox')
  const choices = await target
    .locator('option')
    .evaluateAll((options) => options.map((option) => option.value).filter((key) => key.startsWith('1/1/1@')))
  assert.equal(choices.length, 2)
  await target.selectOption(choices[0])
  await click('应用并重建', repair)
  await ready()
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('solid.v2')).features[3]?.face?.anchor)
  const anchor = (await data()).features[3].face.anchor
  await page.reload()
  await ready()
  assert.deepEqual((await data()).features[3].face.anchor, anchor)

  await click('视图')
  await click('渲染工作室')
  const studio = page.getByRole('dialog', { name: '渲染工作室' })
  await studio.getByText('WebGPU', { exact: true }).waitFor()
  await click('重选表面', studio)
  const box = await studio.locator('.photo-surface').boundingBox()
  await page.mouse.click(box.x + box.width * 0.3, box.y + box.height * 0.55)
  await click('替换材质绑定', studio)
  await click('保存场景', studio)
  await page.waitForFunction(() =>
    JSON.parse(localStorage.getItem('solid.v2')).appearance.faces[0]?.face.includes('@'),
  )
  const binding = (await data()).appearance.faces[0].face
  await studio.getByLabel('关闭').click()
  await page.reload()
  await ready()
  await click('视图')
  await click('渲染工作室')
  await studio.getByRole('button', { name: '面 1 · 原表面材质' }).waitFor()
  assert.ok(await studio.getByRole('button', { name: '面 1 · 原表面材质' }).isEnabled())
  assert.equal((await data()).appearance.faces[0].face, binding)
  await studio.getByLabel('关闭').click()
  const opposite = structuredClone(sample)
  opposite.name = '反面引用验收'
  opposite.features[3].sketch = {
    next: 3, points: { 1: [-20, 0] }, rules: [],
    curves: [{ id: 2, type: 'circle', a: 1, r: 3 }],
  }
  opposite.features.push({
    id: 5, kind: 'profileCut', name: '盲孔', p: { h: 3 }, baseId: 1, sketchId: 4, reverse: true,
  })
  await upload(opposite)
  await repair.waitFor()
  const oppositeKey = await target.locator('option').evaluateAll((options) =>
    options.map((option) => option.value).find((key) => key.startsWith('1/1/-1@') && Number(key.split(',').at(-1)) < 0),
  )
  assert.ok(oppositeKey)
  await target.selectOption(oppositeKey)
  await click('应用并重建', repair)
  await ready()
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('solid.v2')).name === '反面引用验收')
  assert.equal((await data()).features[4].reverse, false)
  assert.deepEqual(errors, [])
  console.log('分裂面重选、草图和材质存档、反面切除方向修复通过')
} finally {
  await browser.close()
  await server.close()
}
