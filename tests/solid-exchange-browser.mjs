import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { preview } from 'vite'

const server = await preview({ preview: { host: '127.0.0.1', port: 0, open: false } })
const browser = await chromium.launch({ channel: 'chrome' })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
page.setDefaultTimeout(10000)
const errors = []
page.on('pageerror', (e) => {
  errors.push(e.message)
  console.error(e.message)
})
const t = (text) => page.getByText(text, { exact: true }).first()
const click = (text) => t(text).click()
const tree = page.locator('.tree')
const editor = page.locator('.editor')
const ready = () => page.locator('footer').filter({ hasText: '就绪' }).waitFor()
const state = () => page.evaluate(() => JSON.parse(localStorage.getItem('solid.v2')))
const upload = (filename, buffer) =>
  page.locator('input[type=file]').setInputFiles({
    name: filename,
    mimeType: filename.endsWith('.step') ? 'model/step' : 'application/json',
    buffer,
  })
const loadProject = async (data) => {
  await upload('sample.json', Buffer.from(JSON.stringify(data)))
  await tree.getByText(data.name, { exact: true }).waitFor()
  await ready()
  await page.waitForFunction((n) => JSON.parse(localStorage.getItem('solid.v2')).name === n, data.name)
}
const committed = () => page.getByTitle('已保存到本机').waitFor()
async function accept() {
  await editor.locator('.primary').click()
  await ready()
  await committed()
}
async function inspect() {
  const dialog = page.locator('.step-dialog')
  await dialog.locator('.step-data,.error').first().waitFor({ timeout: 44000 })
  assert.equal(await dialog.locator('.error').count(), 0, await dialog.innerText())
  const numeric = async (i) =>
    Number.parseFloat((await dialog.locator('.step-data b').nth(i).innerText()).replaceAll(',', ''))
  return { solids: await numeric(0), volume: await numeric(2) }
}
async function exportStep(download = false) {
  await click('导出')
  await click('STEP 实体')
  const metrics = await inspect()
  if (download) {
    const [file] = await Promise.all([page.waitForEvent('download'), click('下载 STEP')])
    metrics.bytes = await readFile(await file.path())
  }
  await click('关闭')
  return metrics
}
const property = (name) => editor.locator('label').filter({ hasText: name })
const pair = JSON.parse(await readFile('examples/body-pair.json', 'utf8'))
const expectVolume = (v, expected) => assert.ok(Math.abs(v - expected) <= 0.001, v + ' != ' + expected)
try {
  await page.goto(server.resolvedUrls.local[0])
  await ready()
  await click('文件')
  await click('双实体加工板示例')
  await click('确定')
  await ready()
  await committed()
  await tree.getByText('右板坯', { exact: true }).click()
  await tree.getByTitle('上移特征', { exact: true }).click()
  await ready()
  await committed()
  assert.deepEqual(
    (await state()).features.map((f) => f.id),
    [2, 1],
  )
  await tree.locator('.row').filter({ hasText: '实体 (2)' }).locator('.disclose').click()
  await tree.getByTitle('重命名实体 · 右侧加工板', { exact: true }).click()
  await tree.getByLabel('实体名称').fill('待打孔的右板')
  await tree.getByRole('button', { name: '保存', exact: true }).click()
  await committed()
  await tree.getByTitle('隐藏实体 · 待打孔的右板', { exact: true }).click()
  await committed()
  assert.equal((await state()).bodyOptions[2].hidden, true)
  await tree.getByTitle('显示实体 · 待打孔的右板', { exact: true }).click()
  await committed()
  const source = await exportStep(true)
  assert.equal(source.solids, 2)
  expectVolume(source.volume, 32448)
  assert.equal((source.bytes.toString().match(/MANIFOLD_SOLID_BREP\(/g) ?? []).length, 2)
  console.log('特征重排保留独立实体，重命名、隐藏和精确导出通过')

  await upload('双板中性文件.step', source.bytes)
  const imported = await inspect()
  assert.equal(imported.solids, 2)
  expectVolume(imported.volume, source.volume)
  await click('导入为零件')
  await ready()
  await committed()
  const original = await state()
  assert.deepEqual(
    original.features
      .map((f) => f.imported.volume)
      .sort((a, b) => a - b)
      .map(Math.round),
    [16128, 16320],
  )

  await page.keyboard.press('Space')
  await click('上视视图')
  await page.getByTitle('只选择面').click()
  const vp = await page.locator('.viewport').boundingBox()
  await page.mouse.click(vp.x + vp.width * 0.7, vp.y + vp.height * 0.525)
  await page.locator('.selection').getByText('孔向导', { exact: true }).click()
  await property('孔型').locator('select').selectOption('thread')
  await editor.getByLabel('螺纹规格').selectOption('M8')
  await property('终止条件').locator('select').selectOption('depth')
  await property('孔深').locator('input').fill('8')
  await editor.getByLabel('螺纹有效深度').fill('6')
  assert.match(await editor.innerText(), /底孔 Ø6.8 mm · 螺距 1.25 mm/)
  await accept()
  const changed = await state()
  assert.deepEqual(changed.features.slice(0, 2), original.features)
  const hole = changed.features.at(-1)
  assert.equal(hole.thread.size, 'M8')
  assert.equal(hole.face.owner, original.features.find((f) => Math.round(f.imported.volume) === 16128).id)
  const machined = await exportStep()
  assert.equal(machined.solids, 2)
  expectVolume(machined.volume, source.volume - Math.PI * 3.4 ** 2 * 8)
  await page.reload()
  await ready()
  await tree.getByText(hole.name, { exact: true }).waitFor()
  expectVolume((await exportStep()).volume, machined.volume)
  console.log('多实体 STEP 分离、指定右板加工 M8 底孔、重开和精确回读通过')

  const overlapping = structuredClone(pair)
  overlapping.name = '布尔加工场景'
  overlapping.features[1].p.x = -12
  await loadProject(overlapping)
  await page.getByTitle('实体布尔', { exact: true }).click()
  await accept()
  const boolean = await exportStep()
  assert.equal(boolean.solids, 2)
  expectVolume(boolean.volume, 32448 - 22 * 28 * 12)
  console.log('保留工具实体，仅对目标实体执行精确布尔切除通过')

  const stock = {
    id: 1,
    kind: 'box',
    name: '毛坯',
    p: { plane: 1, x: 0, y: 0, w: 70, d: 50, offset: 0, h: 18 },
  }
  const sketch = {
    id: 2,
    kind: 'sketch',
    name: '槽轮廓',
    p: { plane: 1, offset: 0 },
    face: { owner: 1, sign: 1 },
    sketch: {
      next: 9,
      points: { 1: [-6, -4], 2: [6, -4], 3: [6, 4], 4: [-6, 4] },
      curves: [
        { id: 5, type: 'line', a: 1, b: 2 },
        { id: 6, type: 'line', a: 2, b: 3 },
        { id: 7, type: 'line', a: 3, b: 4 },
        { id: 8, type: 'line', a: 4, b: 1 },
      ],
      rules: [],
    },
  }
  const cut = { id: 3, kind: 'profileCut', name: '底部槽', sketchId: 2, reverse: true, p: { h: 4 } }
  await loadProject({ ...pair, name: '终止条件验证', features: [stock, sketch, cut], bodyOptions: undefined })
  const editCut = () => tree.getByText('底部槽', { exact: true }).dblclick()
  const mode = () => property('终止条件').locator('select')
  await editCut()
  await mode().selectOption('next')
  await accept()
  expectVolume((await exportStep()).volume, (70 * 50 - 12 * 8) * 18)
  await editCut()
  await mode().selectOption('face')
  await editor.getByLabel('终止面', { exact: true }).selectOption('1/1/-1')
  await accept()
  expectVolume((await exportStep()).volume, (70 * 50 - 12 * 8) * 18)
  await editCut()
  await mode().selectOption('twoSides')
  await editor.getByLabel('反侧深度', { exact: true }).fill('3')
  await accept()
  expectVolume((await exportStep()).volume, 70 * 50 * 18 - 12 * 8 * 4)
  const datum = {
    id: 4,
    kind: 'plane',
    name: '倾斜终止面',
    p: { plane: 1, offset: 14, tilt: 25, azimuth: 0 },
  }
  await loadProject({
    ...pair,
    name: '倾斜终止验证',
    bodyOptions: undefined,
    features: [
      { ...sketch, face: undefined },
      datum,
      {
        id: 5,
        kind: 'profileBoss',
        name: '到斜面凸台',
        sketchId: 2,
        p: { h: 10 },
        extrusion: { kind: 'datum', id: 4 },
      },
    ],
  })
  expectVolume((await exportStep()).volume, (12 * 8 * 14) / Math.cos((25 * Math.PI) / 180))
  console.log('下一面、指定面与两侧独立深度通过 STEP 体积验收')

  const guide = {
    id: 4,
    kind: 'sketch',
    name: '线性导向',
    p: { plane: 1, offset: 0 },
    sketch: {
      next: 4,
      points: { 1: [0, 0], 2: [5, 0] },
      curves: [{ id: 3, type: 'line', a: 1, b: 2, construction: true }],
      rules: [],
    },
  }
  const array = {
    id: 5,
    kind: 'linear',
    name: '多源双向阵列',
    p: { axis: 0, count: 3, step: 16 },
    pattern: { sources: [1, 2], second: { axis: 2, count: 2, step: 12 }, skip: [2, 4] },
  }
  await loadProject({
    ...pair,
    name: '阵列验证',
    bodyOptions: undefined,
    features: [
      { ...stock, name: '源凸台 A', p: { ...stock.p, w: 3, d: 3, h: 4 } },
      { ...stock, id: 2, name: '源凸台 B', p: { ...stock.p, x: 7, w: 4, d: 4, h: 4 } },
      guide,
      array,
    ],
  })
  assert.equal((await exportStep()).solids, 8)
  await tree.getByText(array.name, { exact: true }).dblclick()
  await editor.getByLabel('自选方向', { exact: true }).selectOption('4/3')
  await editor.getByLabel('跳过实例 3', { exact: true }).check()
  await accept()
  const patterned = await exportStep()
  assert.equal(patterned.solids, 6)
  expectVolume(patterned.volume, 300)
  const mirrored = await state()
  await loadProject({
    ...mirrored,
    name: '基准面镜像验证',
    features: [
      ...mirrored.features,
      { id: 6, kind: 'plane', name: '镜像基准面', p: { plane: 2, offset: 65, tilt: 15, azimuth: 0 } },
      {
        id: 7,
        kind: 'mirror',
        name: '多源镜像',
        p: { axis: 0, offset: 0 },
        pattern: { sources: [1, 2], plane: 6 },
      },
    ],
  })
  const mirrorStep = await exportStep()
  expectVolume(mirrorStep.volume, 400)
  assert.equal(mirrorStep.solids, 8)
  assert.deepEqual(errors, [])
  console.log('多源、第二方向、构造线方向、跳过实例及精确导出通过')
} catch (e) {
  if (process.env.SOLID_SHOTS)
    await page.screenshot({ path: process.env.SOLID_SHOTS + '/solid-exchange-fail.png' })
  console.error((await page.locator('body').innerText()).slice(-1400))
  throw e
} finally {
  await browser.close()
  await server.close()
}
