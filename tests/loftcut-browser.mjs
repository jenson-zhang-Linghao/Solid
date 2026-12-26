import { readFile, writeFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import { preview } from 'vite'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
const server = await preview({ preview: { host: '127.0.0.1', port: 0, open: false } })
const browser = await chromium.launch({ channel: 'chrome' })
const page = await browser.newPage({ viewport: { width: 1400, height: 860 } })
page.setDefaultTimeout(8000)
const errors = []
let background = false
page.on('worker', (w) => {
  if (w.url().includes('geometry.worker')) background = true
})
page.on('pageerror', (e) => {
  errors.push(e.message)
  console.error(e)
})
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text().slice(0, 300))
})
const t = (txt) => page.getByText(txt, { exact: true }).first()
const click = (txt) => t(txt).click()
const sk = page.locator('.sk-editor')
const tool = (txt) => sk.getByText(txt, { exact: true }).first().click()
const state = () => page.evaluate(() => JSON.parse(localStorage.getItem('solid.v2')))
const shot = async (name) => {
  if (process.env.SOLID_SHOTS) {
    await page.waitForTimeout(250)
    await page.screenshot({ path: join(process.env.SOLID_SHOTS, name + '.png') })
  }
}
try {
  await page.goto(process.env.SOLID_URL || server.resolvedUrls.local[0])
  await t('WebGPU').waitFor()
  const ready = () => page.locator('footer').filter({ hasText: '就绪' }).waitFor()
  const sample = async (name) => {
    await click('文件')
    await click(name)
    await click('确定')
    await ready()
  }

  const inspect = async (expected, name) => {
    await click('导出')
    await click('STEP 实体')
    const dialog = page.locator('.step-dialog')
    await dialog.locator('.step-data,.error').first().waitFor({ timeout: 20000 })
    assert.equal(await dialog.locator('.error').count(), 0, await dialog.innerText())
    const mass = parseFloat((await dialog.locator('.step-data b').nth(2).innerText()).replaceAll(',', ''))
    console.log('STEP', name ?? '参数修改后', mass, 'mm³')
    if (expected !== undefined) assert.ok(Math.abs(mass - expected) < 0.001, `expected ${expected}`)
    if (name) {
      const [dl] = await Promise.all([page.waitForEvent('download'), click('下载 STEP')])
      const bytes = await readFile(await dl.path())
      assert.match(bytes.toString(), /MANIFOLD_SOLID_BREP/)
      assert.equal(bytes.toString().match(/MANIFOLD_SOLID_BREP\(/g)?.length, 1)

      if (process.env.SOLID_SHOTS) await writeFile(join(process.env.SOLID_SHOTS, name + '.step'), bytes)
    }
    await click('关闭')
  }
  const edit = page.locator('.editor')
  const tree = page.locator('.tree')
  const value = async (name, n) =>
    edit.locator('label').filter({ hasText: name }).locator('input[type=number]').fill(String(n))
  const accept = async () => {
    await edit.locator('.primary').click()
    await edit.waitFor({ state: 'hidden' })
    await ready()
  }

  const frustum = (a, b, h) => (Math.PI * h * (a * a + a * b + b * b)) / 3
  const bore = (r = 11, h = 28, tail = 8) =>
    frustum(18, r, h - 16) + frustum(r, 7, 8) + Math.PI * 7 ** 2 * tail
  const stock = (w, d, h) =>
    (w * d - 9 ** 2 * (4 - Math.PI)) * h - 4 * Math.PI * (3.5 ** 2 * (h - 5) + 6 ** 2 * 5)
  const plate = (r = 11, h = 28, tail = 8) => stock(160, 80, h) - 3 * bore(r, h, tail)
  const cavity = (height = 26) =>
    (height * (2 * 90 * 64 + 2 * Math.PI * 21 ** 2 + (4 * Math.SQRT2 * 154 * 21) / Math.PI)) / 6
  const blind = stock(130, 100, 32) - cavity()
  await sample('渐缩孔安装板示例')
  await shot('tapered-plate')
  await inspect(plate(), 'tapered-plate')
  const open = async (name) => {
    await tree.getByText(name, { exact: true }).dblclick()
    await edit.locator('.cut-inspector').filter({ hasText: 'mm³' }).waitFor()
  }
  const scope = edit.getByLabel('切除范围')
  const section = async (label) => {
    await edit.getByText('轴向剖视', { exact: true }).click()
    await edit.locator('.cut-inspector').filter({ hasText: 'mm³' }).waitFor()
    await page.mouse.move(880, 190)
    await shot(label)
  }
  await open('渐缩孔切除')
  assert.equal(await scope.inputValue(), 'through')
  await edit.getByTitle('查看过渡截面').click()
  await section('loftcut-section')
  await scope.selectOption('limited')
  await value('终点延伸', 4)
  await accept()
  await inspect(plate(11, 28, 4))
  await open('渐缩孔切除')
  await scope.selectOption('through')
  await edit.getByTitle('交换截面和直段').click()
  await accept()
  await inspect(plate())
  await tree.getByText('过渡截面', { exact: true }).dblclick()
  await sk.locator('.sk-dim').filter({ hasText: 'Ø 22' }).locator('text').click()
  await sk.locator('input[name=value]').fill('28')
  await sk.locator('input[name=value]').press('Enter')
  await tool('完成草图')
  await sk.waitFor({ state: 'hidden' })
  await ready()
  await tree.getByText('安装底板', { exact: true }).dblclick()
  await value('高度', 36)
  await accept()
  await page.reload()
  await ready()
  await inspect(plate(14, 36))
  await tree.getByText('过渡截面', { exact: true }).click()
  await page.getByTitle('压缩特征', { exact: true }).click()
  await t('联动停用').waitFor()
  await ready()
  await inspect(stock(160, 80, 36))
  await page.keyboard.press('Control+z')
  await ready()
  await inspect(plate(14, 36))
  console.log('渐缩孔直段、反转、改口径和板厚、阵列、沉孔、重开和压缩撤销通过')
  await sample('方圆盲腔底座示例')
  await shot('pocket')
  await inspect(blind, 'pocket')
  await open('方圆盲腔')
  assert.equal(await scope.inputValue(), 'limited')
  await edit.getByTitle('查看腔底圆').click()
  await section('pocket-section')
  await scope.selectOption('through')
  await accept()
  await inspect(blind - 6 * Math.PI * 21 ** 2)
  console.log('矩形到圆形的盲腔和贯穿切换通过')
  await sample('新建零件')
  const ribbon = (txt) => page.locator('.ribbon').getByText(txt, { exact: true }).click()
  await ribbon('放样切除')
  await t('放样切除需要先创建实体').waitFor()
  await ribbon('拉伸凸台')
  await value('宽度', 100)
  await value('深度', 80)
  await value('高度', 30)
  await accept()
  await page.keyboard.press('Space')
  await click('上视视图')
  await page.waitForTimeout(180)
  const view = await page.locator('.viewport').boundingBox()
  await page.getByTitle('只选择面').click()
  await page.mouse.click(view.x + view.width / 2, view.y + view.height * 0.474)
  await t('面上草绘').waitFor()
  await ribbon('放样切除')
  const circle = async (r, next) => {
    await sk.getByText(next, { exact: true }).waitFor()
    const b = await sk.locator('.sk-canvas').boundingBox(),
      s = Math.min(b.width / 170, b.height / 112)
    for (const x of [0, r]) await page.mouse.click(b.x + b.width / 2 + s * x, b.y + b.height / 2)
    await tool(next)
  }
  await circle(20, '下一截面')
  await sk.getByText('预览切除').waitFor()
  assert.equal(await sk.locator('label').filter({ hasText: '相对偏移' }).locator('input').inputValue(), '-15')
  await circle(10, '预览切除')
  await scope.selectOption('limited')
  await edit.getByText('绘制截面').click()
  await circle(15, '加入放样')
  await accept()
  const cut = 240000 - frustum(20, 10, 15)
  await inspect(cut)
  const doc = await state()
  assert.equal(doc.features.at(-1).kind, 'loftCut')
  assert.equal(doc.features.at(-1).baseId, 1)
  assert.equal(doc.features.at(-1).middleSketchIds.length, 1)
  await open('放样切除1')
  await edit.getByText('环形切除').click()
  await value('环形宽度', 11)
  await edit.locator('.error').filter({ hasText: '壁厚' }).waitFor()
  assert.ok(await edit.locator('.primary').isDisabled())
  await value('环形宽度', 3)
  await accept()
  await inspect(cut + frustum(17, 7, 15))
  console.log('空白工程、面上引导、自动朝内、插入截面、环形槽和尺寸校验通过')
  assert.equal(background, true)
  assert.deepEqual(errors, [])
} catch (e) {
  console.error((await page.locator('body').innerText()).slice(-850))
  await page.screenshot({ path: join(process.env.SOLID_SHOTS || tmpdir(), 'loftcut-failure.png') })
  throw e
} finally {
  await browser.close()
  await server.close()
}
