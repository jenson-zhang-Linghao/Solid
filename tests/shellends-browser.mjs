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

  let tubeStep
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
      if (name === 'flanged-tube') tubeStep = bytes

      assert.match(bytes.toString(), /CYLINDRICAL_SURFACE/)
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

  const open = async (name) => {
    await tree.getByText(name, { exact: true }).dblclick()
    await edit.locator('.cut-inspector').filter({ hasText: 'cm³' }).waitFor()
  }

  const pi = Math.PI

  const area = (w, d, r) => w * d - (4 - pi) * r * r
  const rect = (t = 4) =>
    (area(88, 54, 9) - area(88 - 2 * t, 54 - 2 * t, 9 - t)) * 118 - 8 * pi * 4.5 ** 2 * t
  const tube = (r = 32, t = 4) => pi * ((r * r - (r - t) ** 2) * 94 + (50 ** 2 - r * r - 6 * 4 ** 2) * 9)
  const housing = (wall = 3.5, bottom = 9) =>
    area(132, 86, 10) * 38 -
    area(132 - 2 * wall, 86 - 2 * wall, 10 - wall) * (38 - bottom) -
    7 * wall * pi * 3.5 ** 2 +
    (bottom ? 4 * 11 * pi * (36 - 2.4 ** 2) - 2 * pi * (36 * (bottom - 4) + 81 * 4) : 0)
  const section = async (name) => {
    await edit.getByText('中心剖视').click()
    await edit.locator('.wall-diagram').waitFor()
    await page.mouse.move(970, 180)
    await shot(name)
  }
  const mode = (s) => edit.getByRole('button', { name: s, exact: true })
  const bottom = edit.getByRole('spinbutton', { name: '底厚' })
  await sample('矩形套筒示例')
  await inspect(rect(), 'rect-sleeve')
  await open('双端抽壳')
  assert.equal(await mode('双端开口').getAttribute('aria-pressed'), 'true')
  await page.mouse.move(970, 180)
  await shot('rect-sleeve')
  await section('sleeve-section')
  await value('壁厚', 6)
  await accept()
  await inspect(rect(6))
  console.log('矩形套筒、双壁贯穿孔、阵列和镜像联动通过')
  await sample('法兰圆管示例')
  await inspect(tube(), 'flanged-tube')
  await open('双端抽壳')
  await page.mouse.move(970, 180)
  await shot('flanged-tube')
  await section('tube-section')
  await value('壁厚', 1.5)
  await accept()
  await tree.getByText('管身外形', { exact: true }).dblclick()
  await value('半径', 34)
  await accept()
  await inspect(tube(34, 1.5))
  console.log('圆管贯通、法兰投影和薄壁改径通过')
  await sample('厚底接线盒示例')
  await inspect(housing(), 'junction-box')
  await open('厚底抽壳')
  await section('junction-section')
  assert.equal(await bottom.inputValue(), '9')
  await bottom.fill('38')
  await edit.locator('.error').filter({ hasText: '底厚' }).waitFor()
  assert.ok(await edit.locator('.primary').isDisabled())
  await bottom.fill('4')
  await edit.locator('.error').filter({ hasText: '内底沉孔' }).waitFor()
  assert.ok(await edit.locator('.primary').isDisabled())
  await bottom.fill('12')
  await value('壁厚', 4.5)
  await accept()
  await inspect(housing(4.5, 12))
  await open('厚底抽壳')
  await mode('双端开口').click()
  await edit.locator('.shell-affected summary').filter({ hasText: '联动停用 7 项' }).click()
  assert.ok(await edit.locator('.shell-affected').getByText('内底沉孔').isVisible())
  await edit.locator('.wall-diagram').waitFor()
  await page.mouse.move(970, 180)
  await shot('junction-through')
  await accept()
  assert.equal(await tree.getByText('联动停用', { exact: true }).count(), 7)
  await inspect(housing(4.5, 0))
  await page.keyboard.press('Control+z')
  await ready()
  await inspect(housing(4.5, 12))
  await page.keyboard.press('Control+y')
  await ready()
  await page.reload()
  await ready()
  const doc = await state()
  assert.equal(doc.features[2].through, true)
  assert.equal(doc.features[2].p.bottom, 12)
  await open('厚底抽壳')
  await mode('单端开口').click()
  assert.equal(await bottom.inputValue(), '12')
  await accept()
  assert.equal(await tree.getByText('联动停用', { exact: true }).count(), 0)
  await inspect(housing(4.5, 12))
  console.log('独立底厚、沉孔与安装柱停用、撤销重做、重开恢复通过')
  await sample('新建零件')
  const ribbon = (txt) => page.locator('.ribbon').getByText(txt, { exact: true }).click()
  await ribbon('抽壳')
  await t('抽壳需要先创建实体').waitFor()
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

  await page.keyboard.press('Space')
  await click('下视视图')
  await page.waitForTimeout(220)
  await page.keyboard.down('Shift')
  await page.mouse.click(view.x + view.width / 2, view.y + view.height * 0.474)
  await page.keyboard.up('Shift')
  await ribbon('抽壳')
  assert.equal(await mode('双端开口').getAttribute('aria-pressed'), 'true')
  await edit.getByLabel('开口方向').selectOption('1/2/1')
  await value('壁厚', 4)
  await accept()
  await inspect(240000 - 100 * 72 * 22)
  await open('抽壳1')
  await mode('单端开口').click()
  await edit.getByLabel('独立底厚').check()
  assert.equal(await bottom.inputValue(), '4')
  await bottom.fill('14')
  await accept()
  await inspect(240000 - 86 * 72 * 22)
  await open('抽壳1')
  await edit.getByLabel('独立底厚').uncheck()
  await value('壁厚', 5)
  await accept()
  await inspect(240000 - 95 * 70 * 20)
  console.log('空白件双面预选、方向切换、独立底厚和跟随壁厚通过')
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: '法兰圆管.step', mimeType: 'model/step', buffer: tubeStep })
  await click('导入为零件')
  await page.locator('.step-dialog').waitFor({ state: 'hidden' })
  await ready()
  assert.equal((await state()).features[0].kind, 'stepBase')
  await inspect(tube())
  console.log('法兰圆管重新导入为单实体并再次导出通过')
  assert.equal(background, true)
  assert.deepEqual(errors, [])
} catch (e) {
  console.error((await page.locator('body').innerText()).slice(-850))
  await page.screenshot({ path: join(process.env.SOLID_SHOTS || tmpdir(), 'shellends-failure.png') })
  throw e
} finally {
  await browser.close()
  await server.close()
}
