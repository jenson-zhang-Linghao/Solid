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

  const volume = (r = 18, z = 36, w = 3) => {
    const tube = (a, b, h) => Math.PI * h * w * (a + b - w)
    return tube(40, 40, 14) + tube(40, r, z) + tube(r, 18, 54 - z) + tube(18, 36, 62) + tube(36, 36, 12)
  }
  const joint = (w, h, r, t) => {
    const segment = (radius, z) =>
      (z * (2 * w * h + 2 * Math.PI * radius ** 2 + (4 * Math.SQRT2 * (w + h) * radius) / Math.PI)) / 6
    return segment(r, 46) + segment(t, 44) + Math.PI * (10 * r * r + 12 * t * t)
  }
  await sample('双向方圆接头示例')
  await shot('adapter')
  await inspect(joint(90, 64, 32, 25) - joint(84, 58, 29, 22), 'adapter')
  await sample('文丘里管示例')
  await shot('venturi')
  await inspect(volume(), 'venturi')
  const open = async (name = '管身放样') => {
    await tree.getByText(name, { exact: true }).dblclick()
    await edit.locator('.loft-diagram svg').waitFor()
  }
  const title = (txt) => edit.getByTitle(txt, { exact: true }).click()
  const rows = edit.locator('.loft-row')
  const order = () => rows.locator('select').evaluateAll((els) => els.map((el) => +el.value))
  await open()
  await rows.nth(1).hover()
  await page.getByLabel('当前截面 喉部起点').waitFor()
  await shot('multiloft-edit')
  await rows.nth(2).hover()
  await page.getByLabel('当前截面 喉部终点').waitFor()
  await value('截面壁厚', 19)
  await edit.locator('.error').filter({ hasText: '喉部起点' }).waitFor()
  await value('截面壁厚', 3)
  assert.deepEqual(await order(), [1, 2, 3, 4])
  await title('下移喉部起点')
  await edit.locator('.error').filter({ hasText: '顺序' }).waitFor()
  assert.ok(await edit.locator('.primary').isDisabled())
  await title('按位置排序')
  assert.deepEqual(await order(), [1, 2, 3, 4])
  await title('移除喉部终点')
  assert.deepEqual(await order(), [1, 2, 4])
  await edit.getByLabel('添加已有草图').selectOption('3')
  assert.deepEqual(await order(), [1, 2, 3, 4])
  await title('交换截面和直段')
  assert.deepEqual(await order(), [4, 3, 2, 1])
  await accept()
  await inspect(volume())
  await tree.getByText('喉部起点', { exact: true }).dblclick()
  await sk.locator('.sk-dim').filter({ hasText: 'Ø 36' }).locator('text').click()
  await sk.locator('input[name=value]').fill('44')
  await sk.locator('input[name=value]').press('Enter')
  const offset = sk.locator('label').filter({ hasText: '平面偏移' }).locator('input')
  await offset.fill('30')
  await offset.press('Enter')
  await tool('完成草图')
  await sk.waitFor({ state: 'hidden' })
  await ready()
  await page.reload()
  await ready()
  await inspect(volume(22, 30))
  assert.deepEqual((await state()).features.at(-1).middleSketchIds, [3, 2])
  console.log('顺序检查、自动排序、移除、复用、反转、尺寸与偏移修改、重开通过')
  await tree.getByText('喉部起点', { exact: true }).click()
  await page.getByTitle('压缩特征', { exact: true }).click()
  await t('联动停用').waitFor()
  await page.keyboard.press('Control+z')
  await ready()
  await inspect(volume(22, 30))
  await sample('偏心变径接头示例')
  await open('偏心放样')
  const circle = async (r, action) => {
    await sk.getByText(action, { exact: true }).waitFor()
    const box = await sk.locator('.sk-canvas').boundingBox()
    const scale = Math.min(box.width / 170, box.height / 112)
    const hit = (u, v) =>
      page.mouse.click(box.x + box.width / 2 + u * scale, box.y + box.height / 2 - v * scale)
    await hit(0, 0)
    await hit(r, 0)
    await tool(action)
  }
  const draw = async (r) => {
    await edit.getByText('绘制截面').click()
    await circle(r, '加入放样')
    await sk.waitFor({ state: 'hidden' })
    await edit.locator('.loft-diagram svg').waitFor()
  }
  await draw(15)
  assert.deepEqual(await order(), [1, 5, 3])
  await edit.getByText('取消').click()
  await ready()
  assert.equal((await state()).features.length, 4)
  await open('偏心放样')
  await draw(15)
  await accept()
  assert.deepEqual(
    (await state()).features.map((f) => f.id),
    [1, 2, 3, 5, 4],
  )
  await inspect(Math.PI * 3 * (12 * 81 + 30 * 54 + 30 * 36 + 14 * 45))
  await page.keyboard.press('Control+z')
  await ready()
  assert.equal((await state()).features.length, 4)
  console.log('双截面旧工程添加中间草图、取消和整步撤销通过')
  await sample('新建零件')
  await page.locator('.ribbon').getByText('放样', { exact: true }).click()
  await circle(30, '下一截面')
  await circle(25, '预览放样')
  await draw(15)
  await draw(20)
  assert.deepEqual(await order(), [1, 5, 4, 2])
  await accept()
  const frustum = (a, b, h) => (Math.PI * h * (a * a + a * b + b * b)) / 3
  const solid = frustum(30, 20, 12.5) + frustum(20, 15, 12.5) + frustum(15, 25, 25)
  await inspect(solid)
  await page.keyboard.press('Space')
  await click('上视视图')
  await page.waitForTimeout(180)
  const view = await page.locator('.viewport').boundingBox()
  await page.getByTitle('只选择面').click()
  await page.mouse.click(view.x + view.width / 2, view.y + view.height * 0.474)
  await click('面上草绘')
  await sk.locator('.face-binding').waitFor()
  await tool('圆')
  await circle(5, '拉伸切除')
  await edit.locator('label').filter({ hasText: '终止条件' }).locator('select').selectOption('depth')
  await edit.locator('input[type=number]').fill('8')
  await accept()
  await inspect(solid - 200 * Math.PI)
  await open('放样1')
  await draw(10)
  await accept()
  await page.reload()
  await ready()
  const edited = solid - frustum(15, 25, 25) + frustum(15, 10, 12.5) + frustum(10, 25, 12.5) - 200 * Math.PI
  await inspect(edited)
  const features = (await state()).features
  assert.equal(features.length, 8)
  assert.equal(features.at(-2).face.owner, 3)
  assert.equal(features.at(-3).kind, 'loft')
  console.log('空白工程多次插入、端面盲孔、回到上游插入截面和重开通过')
  assert.equal(background, true)
  assert.deepEqual(errors, [])
} catch (e) {
  console.error((await page.locator('body').innerText()).slice(-850))
  await page.screenshot({ path: join(process.env.SOLID_SHOTS || tmpdir(), 'multiloft-failure.png') })
  throw e
} finally {
  await browser.close()
  await server.close()
}
