import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import { preview } from 'vite'

const server = await preview({ preview: { host: '127.0.0.1', port: 0 } })
let browser
try {
  browser = await chromium.launch({ channel: 'chrome' })
  const page = await browser.newPage({ viewport: { width: 1480, height: 980 } })
  const fallback = process.env.SOLID_WEBGL2 === '1'
  if (fallback) await page.addInitScript(() => Object.defineProperty(navigator, 'gpu', { value: undefined }))
  page.setDefaultTimeout(20000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const app = page.locator('.assembly-app')
  const tree = app.getByRole('complementary', { name: '装配结构' })
  const properties = app.getByRole('complementary', { name: '实例属性' })
  const button = (name, root = app) => root.getByRole('button', { name, exact: true }).first()
  const click = (name, root) => button(name, root).click()
  const dialog = (name) => app.getByRole('dialog', { name, exact: true })
  const saved = () => app.getByText('已保存到本机', { exact: true }).waitFor()
  const select = (name) => click('选择实例 ' + name, tree)
  const checkFree = (total) =>
    app
      .getByLabel('装配剩余自由度')
      .getByText(total + ' 装配自由度', { exact: true })
      .waitFor()

  async function download(label, root) {
    const [result] = await Promise.all([page.waitForEvent('download'), click(label, root)])
    return readFile(await result.path(), 'utf8')
  }
  const document = async () => JSON.parse(await download('导出装配'))
  const upload = (name, content) => ({
    name,
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(content)),
  })
  const group = (id, name, parent) => ({
    id,
    parent,
    name,
    hidden: false,
    position: [0, 0, 0],
    rotation: [0, 0, 0, 1],
  })
  async function apply(mate) {
    await click('应用配合', mate)
    await mate.waitFor({ state: 'hidden' })
    await saved()
  }
  async function inspect(message) {
    await click('干涉检查')
    await properties.getByText(message, { exact: true }).waitFor()
  }
  async function registerBushing(assembly) {
    await select('轴套')
    await click('登记替换修订', properties)
    const replacement = dialog('登记替换修订')
    const part = structuredClone(assembly.revisions.find((r) => r.id === 'bushing-a').part)
    part.features[1].id = 3
    await app.getByLabel('打开零件文件').setInputFiles(upload('bushing-b.json', part))
    await replacement.getByLabel('修订号').fill('B')
    await click('登记并替换', replacement)
    await replacement.waitFor({ state: 'hidden' })
    await saved()
  }
  function shaftAngle(model) {
    const shaft = model.instances.find((i) => i.id === 3)
    const [x, y, z] = shaft.rotation
    assert.ok(Math.abs(x) < 1e-5 && Math.abs(y) < 1e-5)
    return (Math.acos(1 - 2 * z ** 2) * 180) / Math.PI
  }

  await page.goto(server.resolvedUrls.local[0] + '#assembly')
  await app
    .locator('.assembly-backend')
    .getByText(fallback ? 'WebGL 2' : 'WebGPU', { exact: true })
    .waitFor()
  await click('支座与轴套示例')
  await saved()
  const original = await document()
  const nested = {
    ...original,
    name: '两层导向夹具',
    next: 10,
    groups: [group(7, '定位总成'), group(8, '支承支路', 7), group(9, '导向支路', 7)],
    instances: original.instances.map((item) =>
      item.id === 3 ? { ...item, parent: 9, position: [0, 0, 40] } : { ...item, parent: 8 },
    ),
  }
  await app.getByLabel('打开装配文件').setInputFiles(upload('nested.solid-assembly.json', nested))
  await page.waitForFunction(
    () => document.querySelector('[aria-label="装配名称"]')?.value === '两层导向夹具',
  )
  await saved()
  await checkFree(3)

  await select('导向轴')
  await click('添加配合')
  let mate = dialog('添加配合')
  await mate.getByLabel('配合类型').selectOption('distance')
  await mate.getByLabel('配合距离（mm）').fill('3')
  await click('从视口选取 A', mate)
  await app.getByLabel('装配视图方向').selectOption('上视')
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  )
  const view = await app.locator('.assembly-viewport').boundingBox()
  await page.mouse.click(view.x + view.width * 0.7, view.y + view.height * 0.55)
  await mate.getByText('已选取引用 A', { exact: true }).waitFor()
  assert.equal(await mate.getByLabel('实例 A').inputValue(), '1')
  assert.equal(await mate.getByLabel('引用 A').inputValue(), 'face:1/1/1')
  await click('从视口选取 B', mate)
  await select('导向轴')
  assert.equal(await mate.getByLabel('实例 B').inputValue(), '3')
  assert.equal(
    await mate.getByLabel('实例 B').locator('option:checked').innerText(),
    '定位总成 / 导向支路 / 导向轴',
  )
  await mate.getByLabel('引用 B').selectOption('face:1/1/-1')
  await mate.getByLabel('反向对齐').check()
  await apply(mate)
  await checkFree(2)
  assert.equal(Number(await properties.getByLabel('位置 Z').inputValue()), 17)
  await properties
    .getByLabel('实例剩余自由度')
    .getByText('1 自由度 · 0 平移 / 1 转动', { exact: true })
    .waitFor()

  await click('添加配合')
  mate = dialog('添加配合')
  await mate.getByLabel('配合类型').selectOption('angle')
  await mate.getByLabel('配合角度（°）').fill('37')
  await mate.getByLabel('引用 A').selectOption('axis:X')
  await mate.getByLabel('引用 B').selectOption('axis:X')
  await apply(mate)
  await checkFree(1)
  await properties
    .getByLabel('实例剩余自由度')
    .getByText('0 自由度 · 0 平移 / 0 转动', { exact: true })
    .waitFor()
  const matched = await document()
  assert.deepEqual(
    matched.mates.map(({ kind }) => kind),
    ['concentric', 'coincident', 'concentric', 'distance', 'angle'],
  )
  assert.equal(Number(await properties.getByLabel('位置 Z').inputValue()), 17)
  assert.ok(Math.abs(shaftAngle(matched) - 37) < 0.001)
  console.log('两层装配跨支路面选与结构树选取，距离与角度配合组合，剩余自由度 3 → 2 → 1 通过')

  await inspect('未发现体积干涉')
  await click('关闭干涉结果', properties)
  await properties.getByLabel('零件修订').selectOption('shaft-b')
  await saved()
  await properties.getByLabel('零件配置').selectOption('加粗')
  await saved()
  await checkFree(1)
  const upgraded = await document()
  const previousPose = matched.instances[2]
  assert.deepEqual(upgraded.instances[2].position, previousPose.position)
  assert.deepEqual(upgraded.instances[2].rotation, previousPose.rotation)
  await inspect('发现 1 对体积干涉')
  const interference = properties.getByRole('button', {
    name: /定位总成 \/ 支承支路 \/ 轴套.*↔.*定位总成 \/ 导向支路 \/ 导向轴/,
  })
  const overlap = Number.parseFloat(await interference.locator('small').innerText())
  assert.ok(Math.abs(overlap - Math.PI * (9 ** 2 - 8.1 ** 2) * 4) < 0.1, String(overlap))
  await interference.click()
  assert.equal(await interference.getAttribute('aria-pressed'), 'true')
  await click('关闭干涉结果', properties)

  await registerBushing(upgraded)
  await tree.getByText('引用失联 · 待修复', { exact: true }).waitFor()
  await click('定位配合 6', tree)
  const diagnosis = properties.getByRole('region', { name: '配合定位', exact: true })
  await diagnosis.getByText('引用 A 已失联，请重选面或轴', { exact: true }).waitFor()
  assert.match(await diagnosis.innerText(), /A · 定位总成 \/ 支承支路 \/ 轴套/)
  assert.match(await diagnosis.innerText(), /B · 定位总成 \/ 导向支路 \/ 导向轴/)
  await tree.getByTitle('编辑配合 6').click()
  mate = dialog('编辑配合')
  assert.equal(await mate.getByLabel('引用 A').inputValue(), '')
  assert.equal(await mate.getByLabel('引用 B').inputValue(), 'edge:1/2/0')
  await mate.getByLabel('引用 A').selectOption('edge:3/2/0/entry')
  await apply(mate)
  await checkFree(1)
  assert.equal(await tree.getByText('引用失联 · 待修复', { exact: true }).count(), 0)
  await inspect('发现 1 对体积干涉')
  await click('关闭干涉结果', properties)
  await click('物料清单')
  const bom = dialog('物料清单')
  await bom.getByLabel('清单视图').selectOption('tree')
  const csv = await download('下载 CSV', bom)
  assert.match(csv, /"定位总成 \/ 导向支路","ASM-103","导向轴","B","加粗",1/)
  assert.match(csv, /"定位总成 \/ 支承支路","ASM-102","轴套","B","默认",1/)
  await click('关闭', bom)
  console.log('换版后位姿、失联侧定位与重选、跨层干涉和分层 BOM 通过，干涉体积 ' + overlap + ' mm³')

  const stable = await document()
  await select('导向轴')
  await click('添加配合')
  mate = dialog('添加配合')
  await mate.getByLabel('配合类型').selectOption('distance')
  await mate.getByLabel('配合距离（mm）').fill('9')
  await mate.getByLabel('引用 A').selectOption('face:1/1/1')
  await mate.getByLabel('引用 B').selectOption('face:1/1/-1')
  await mate.getByLabel('反向对齐').check()
  await click('应用配合', mate)
  await mate
    .getByRole('alert')
    .getByText(/已保留上一次可用位姿.*配合 10.*配合 12/)
    .waitFor()
  await click('取消', mate)
  assert.deepEqual(await document(), stable)

  // A second, compatible end distance pins the length too. Switching to the
  // shorter revision must fail atomically, retaining both geometry and pose.
  await click('添加配合')
  mate = dialog('添加配合')
  await mate.getByLabel('配合类型').selectOption('distance')
  await mate.getByLabel('配合距离（mm）').fill('52')
  await mate.getByLabel('引用 A').selectOption('face:1/1/1')
  await mate.getByLabel('引用 B').selectOption('face:1/1/1')
  await apply(mate)
  await checkFree(1)
  const beforeRejectedRevision = await document()
  await properties.getByLabel('零件修订').selectOption('shaft-a')
  await app
    .locator('.assembly-status')
    .getByText(/已保留上一次可用位姿/)
    .waitFor()
  assert.equal(await properties.getByLabel('零件修订').inputValue(), 'shaft-b')
  assert.deepEqual(await document(), beforeRejectedRevision)
  await page.reload()
  await saved()
  await checkFree(1)
  assert.deepEqual(await document(), beforeRejectedRevision)
  assert.deepEqual(errors, [])
  console.log('矛盾距离与冲突换版均未改动装配文档或上一次可用位姿，刷新重开一致')
} finally {
  await browser?.close()
  await server.close()
}
