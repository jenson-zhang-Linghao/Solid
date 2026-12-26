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
      if (name === 'reducer') assert.match(bytes.toString(), /CYLINDRICAL_SURFACE/)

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

  const disc = (a, b, h = 60) => Math.PI * ((h * (a * a + a * b + b * b)) / 3 + 12 * a * a + 14 * b * b)
  await sample('偏心变径接头示例')
  await shot('reducer')
  const mass = disc(42, 24) - disc(39, 21)
  await inspect(mass, 'reducer')
  await tree.getByText('偏心放样').dblclick()
  await edit.locator('.loft-diagram svg').waitFor()
  await shot('loft-edit')
  await value('截面壁厚', 0)
  await edit.locator('.error').filter({ hasText: '壁厚' }).waitFor()
  await value('截面壁厚', 24)
  await edit.locator('.error').filter({ hasText: '壁厚' }).waitFor()
  assert.ok(await edit.locator('.primary').isDisabled())
  await value('截面壁厚', 3)
  await edit.locator('[title="交换截面和直段"]').click()
  assert.equal(
    await edit.locator('label').filter({ hasText: '起点直段' }).locator('input').inputValue(),
    '14',
  )
  await accept()
  await inspect(mass)
  await tree.getByText('小端基准面').dblclick()
  await value('偏移', 85)
  await accept()
  await tree.getByText('小端截面').dblclick()
  const dim = async (text, n) => {
    await sk.locator('.sk-dim').filter({ hasText: text }).locator('text').click()
    await sk.locator('input[name=value]').fill(String(n))
    await sk.locator('input[name=value]').press('Enter')
  }
  await dim('Ø 48', 40)
  await dim('X 18', 12)
  await tool('完成草图')
  await sk.waitFor({ state: 'hidden' })
  await ready()
  await tree.getByText('偏心放样').dblclick()
  await edit.locator('.sweep-report').getByText('12 mm', { exact: true }).waitFor()
  await accept()
  await page.reload()
  await ready()
  await inspect(disc(42, 20, 85) - disc(39, 17, 85))
  console.log('偏心接头、交换截面、薄壁校验、平面与草图联动、重开通过')
  await sample('方圆过渡管示例')
  await shot('transition')
  const duct = (w, h, r) => 28 * w * h + 32 * Math.PI * r * r + (40 * Math.SQRT2 * (w + h) * r) / Math.PI
  await inspect(duct(90, 64, 24) - duct(84, 58, 21), 'transition')
  await sample('新建零件')
  const loft = () => page.locator('.ribbon').getByText('放样', { exact: true }).click()
  await loft()
  await sk.waitFor()
  const box = await sk.locator('.sk-canvas').boundingBox()
  const scale = Math.min(box.width / 170, box.height / 112)
  const hit = (u, v) =>
    page.mouse.click(box.x + box.width / 2 + u * scale, box.y + box.height / 2 - v * scale)
  await hit(0, 0)
  await hit(30, 0)
  await tool('下一截面')
  await sk.locator('.loft-outline').waitFor()
  await hit(10, 0)
  await hit(25, 0)
  await page.mouse.move(800, 100)
  await shot('loft-guide')
  await tool('预览放样')
  await edit.getByText('薄壁').click()
  await value('截面壁厚', 2)
  await accept()
  await inspect(Math.PI * 50 * (2 * 45 - 4))
  await page.keyboard.press('Control+z')
  await ready()
  assert.equal((await state()).features.length, 2)
  await loft()
  await accept()
  await inspect((Math.PI * 50 * (30 ** 2 + 30 * 15 + 15 ** 2)) / 3)
  console.log('方圆过渡、空白分步绘制、薄壁、撤销、复用草图、实心放样通过')
  await sample('新建零件')
  await loft()
  await tool('矩形')
  await hit(-40, -30)
  await hit(40, 30)
  await tool('下一截面')
  await sk.locator('.loft-outline').waitFor()
  await tool('矩形')
  await hit(20, 15)
  await hit(-20, -15)
  const offset = sk.locator('label').filter({ hasText: '平面偏移' }).locator('input')
  await offset.fill('0')
  await offset.press('Enter')
  await tool('预览放样')
  await sk.locator('.error').filter({ hasText: '共面' }).waitFor()
  await offset.fill('-60')
  await offset.press('Enter')
  await tool('预览放样')
  await accept()
  await inspect((60 * (80 * 60 + 4 * 60 * 45 + 40 * 30)) / 6)
  console.log('矩形放样、共面拦截、负偏移通过')
  await page.keyboard.press('Space')
  await click('上视视图')
  await page.waitForTimeout(180)
  const view = await page.locator('.viewport').boundingBox()
  await page.getByTitle('只选择面').click()
  await page.mouse.click(view.x + view.width / 2, view.y + view.height * 0.474)
  await click('面上草绘')
  await sk.locator('.face-binding').waitFor()
  await tool('圆')
  await hit(0, 0)
  await hit(5, 0)
  await tool('拉伸切除')
  await edit.locator('label').filter({ hasText: '终止条件' }).locator('select').selectOption('depth')
  await edit.locator('input[type=number]').fill('10')
  await accept()
  await inspect(168000 - 250 * Math.PI)
  console.log('放样端面选取、草绘盲孔与 STEP 通过')
  await sample('新建零件')
  await loft()
  for (const [r, hole, next] of [
    [30, 25, '下一截面'],
    [15, 12, '预览放样'],
  ]) {
    await sk.getByText(next, { exact: true }).waitFor()
    await hit(0, 0)
    await hit(r, 0)
    await hit(0, 0)
    await hit(hole, 0)
    await tool(next)
  }
  await edit.getByText('内壁由两张草图的同心圆定义。').waitFor()
  await accept()
  await inspect((50 * Math.PI * (30 ** 2 + 30 * 15 + 15 ** 2 - 25 ** 2 - 25 * 12 - 12 ** 2)) / 3)
  console.log('不同端部壁厚的双圆环放样通过')
  assert.equal(background, true)
  assert.deepEqual(errors, [])
} catch (e) {
  console.error((await page.locator('body').innerText()).slice(-850))
  await page.screenshot({ path: join(process.env.SOLID_SHOTS || tmpdir(), 'loft-failure.png') })
  throw e
} finally {
  await browser.close()
  await server.close()
}
