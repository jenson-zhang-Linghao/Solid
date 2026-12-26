import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import { preview } from 'vite'

const server = await preview({ preview: { host: '127.0.0.1', port: 0 } })
const browser = await chromium.launch({ channel: 'chrome' })
const context = await browser.newContext({ viewport: { width: 1440, height: 980 } })
const page = await context.newPage()
page.setDefaultTimeout(10000)
const errors = []
page.on('pageerror', (e) => {
  errors.push(e.message)
  console.error(e.message)
})
const button = (name, parent = page) => parent.getByRole('button', { name, exact: true }).first()
const click = (name, parent) => button(name, parent).click()
const app = page.locator('.assembly-app')
const dialog = (name) => app.getByRole('dialog', { name, exact: true })
const property = (name) =>
  app.getByRole('complementary', { name: '实例属性' }).getByLabel(name, { exact: true })
const choose = (name) => click('选择实例 ' + name, app)
const wait = (name) => app.getByText(name, { exact: true }).first().waitFor()
const saved = () => wait('已保存到本机')
async function download(name, root = app) {
  const [file] = await Promise.all([page.waitForEvent('download'), click(name, root)])
  return await readFile(await file.path(), 'utf8')
}
async function position(x, y, z) {
  for (const [i, name] of ['X', 'Y', 'Z'].entries()) await property('位置 ' + name).fill(String([x, y, z][i]))
  await click('应用位置', app)
}
async function insert(id, configuration) {
  await click('插入零件', app)
  const modal = dialog('插入零件')
  await modal.getByLabel('目录零件与修订').selectOption(id)
  await modal.getByLabel('插入配置').selectOption(configuration)
  await click('插入所选零件', modal)
  await modal.waitFor({ state: 'hidden' })
}
async function inspect(expected) {
  await click('干涉检查', app)
  await wait(expected)
}
function closeInspection() {
  return click('关闭干涉结果', app)
}

try {
  await page.goto(server.resolvedUrls.local[0])
  await page.locator('main footer').filter({ hasText: '就绪' }).waitFor()
  await click('文件')
  await click('装配工作台')
  await click('支座与轴套示例', app)
  await saved()
  await app.locator('.assembly-viewport canvas').waitFor()
  await choose('定位支座')
  await wait('已固定')
  assert.ok(await property('位置 X').isDisabled())
  await choose('导向轴')
  await wait('2 自由度 · 1 平移 / 1 转动')
  await wait('3 装配自由度')

  // Concentric and coincident mates are added through the real face/axis selectors.
  await click('移除配合 6', app)
  await position(24, -12, 4)
  await click('添加配合', app)
  let editor = dialog('添加配合')
  await editor.getByLabel('实例 A').selectOption('2')
  await editor.getByLabel('引用 A').selectOption('edge:2/2/0/entry')
  await editor.getByLabel('引用 B').selectOption('edge:1/2/0')
  await click('应用配合', editor)
  await editor.waitFor({ state: 'hidden' })
  await wait('2 自由度 · 1 平移 / 1 转动')
  assert.equal(Number(await property('位置 X').inputValue()), 0)
  assert.equal(Number(await property('位置 Y').inputValue()), 0)
  assert.equal(Number(await property('位置 Z').inputValue()), 4)

  // In front view the upper exposed portion of the shaft is picked directly.
  await app.getByLabel('装配视图方向').selectOption('前视')
  await click('拖动平移实例', app)
  const viewport = await app.locator('.assembly-viewport').boundingBox()
  await page.mouse.move(viewport.x + viewport.width * 0.5, viewport.y + viewport.height * 0.36)
  await page.mouse.down()
  await page.mouse.move(viewport.x + viewport.width * 0.5 + 45, viewport.y + viewport.height * 0.36 - 32, {
    steps: 5,
  })
  await page.mouse.up()
  await saved()
  assert.equal(Number(await property('位置 X').inputValue()), 0)
  assert.ok(Number(await property('位置 Z').inputValue()) > 4)

  await click('添加配合', app)
  editor = dialog('添加配合')
  await editor.getByLabel('配合类型').selectOption('coincident')
  await editor.getByLabel('实例 A').selectOption('1')
  await editor.getByLabel('引用 A').selectOption('face:1/1/1')
  await editor.getByLabel('引用 B').selectOption('face:1/1/-1')
  await click('应用配合', editor)
  await editor.waitFor({ state: 'hidden' })
  await wait('1 自由度 · 0 平移 / 1 转动')
  assert.equal(Number(await property('位置 Z').inputValue()), 14)
  await saved()
  await page.reload()
  await saved()
  await choose('导向轴')
  await wait('1 自由度 · 0 平移 / 1 转动')
  assert.equal(Number(await property('位置 Z').inputValue()), 14)
  console.log('固定件、真实面轴配合、受约束拖动和重开保持位置通过')

  await inspect('未发现体积干涉')
  await closeInspection()
  await property('零件配置').selectOption('加粗')
  await inspect('发现 1 对体积干涉')
  const pair = app.locator('.assembly-conflict')
  assert.match(await pair.innerText(), /轴套 \/ 导向轴[\s\S]*mm³/)
  await pair.click()
  assert.equal(await pair.getAttribute('aria-pressed'), 'true')
  if (process.env.SOLID_ASSEMBLY_SCREENSHOT)
    await page.screenshot({ path: process.env.SOLID_ASSEMBLY_SCREENSHOT })
  await choose('导向轴')
  await property('零件配置').selectOption('标准')
  await inspect('未发现体积干涉')
  await closeInspection()

  await insert('shaft-a', '标准')
  await insert('shaft-a', '加粗')
  await insert('shaft-b', '标准')
  await click('隐藏', app)
  await click('物料清单', app)
  const bom = dialog('物料清单')
  const rows = await bom.locator('tbody tr').allTextContents()
  assert.equal(rows.filter((r) => r.includes('ASM-103')).length, 3)
  const csv = await download('下载 CSV', bom)
  assert.match(csv, /"ASM-103","导向轴","A","标准",2/)
  assert.match(csv, /"ASM-103","导向轴","A","加粗",1/)
  assert.match(csv, /"ASM-103","导向轴","B","标准",1/)
  await click('关闭', bom)

  const assembly = await download('导出装配')
  const parsed = JSON.parse(assembly)
  assert.equal(parsed.instances.length, 6)
  assert.equal(parsed.instances.at(-1).revisionId, 'shaft-b')
  assert.equal(parsed.instances.at(-1).hidden, true)
  await click('新建', app)
  await wait('0 装配自由度')
  await app.getByLabel('打开装配文件').setInputFiles({
    name: 'fixture.solid-assembly.json',
    mimeType: 'application/json',
    buffer: Buffer.from(assembly),
  })
  await saved()
  await choose('导向轴')
  assert.equal(Number(await property('位置 Z').inputValue()), 14)
  assert.equal(await property('零件修订').inputValue(), 'shaft-a')

  await click('插入零件', app)
  await app.getByLabel('打开零件文件').setInputFiles({
    name: 'imported-plate.json',
    mimeType: 'application/json',
    buffer: await readFile('examples/configured-bracket.json'),
  })
  await click('登记并插入', dialog('插入零件'))
  await saved()
  assert.equal(await property('零件配置').inputValue(), '标准')
  console.log('轴径干涉及定位、BOM 分组、文件往返与外部零件插入通过')

  const second = await context.newPage()
  try {
    await second.goto(server.resolvedUrls.local[0] + '#assembly')
    await second.locator('.assembly-footer').getByText('已保存到本机', { exact: true }).waitFor()
    const rename = async (tab, name) => {
      const field = tab.getByLabel('装配名称', { exact: true })
      await field.fill(name)
      await field.press('Enter')
    }
    await rename(page, '主窗口装配修订')
    await saved()
    await rename(second, '并发装配修改')
    await second
      .locator('.assembly-footer')
      .getByText(/装配已在其他窗口更新/)
      .waitFor()
    await page.reload()
    await saved()
    assert.equal(await app.getByLabel('装配名称').inputValue(), '主窗口装配修订')
    console.log('并发保存保留先写入的装配，后写入窗口收到冲突提示')
  } finally {
    await second.close()
  }

  assert.deepEqual(errors, [])
} catch (error) {
  console.error((await page.locator('body').innerText()).slice(0, 1800))
  throw error
} finally {
  await browser.close()
  await new Promise((resolve) => server.httpServer.close(resolve))
}
