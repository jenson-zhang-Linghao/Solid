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

  let hubStep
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
      if (name === 'drafted-hub') hubStep = bytes

      assert.match(bytes.toString(), /CYLINDRICAL_SURFACE/)
      if (name === 'drafted-hub') assert.match(bytes.toString(), /CONICAL_SURFACE/)
      if (name === 'drafted-base') {
        assert.doesNotMatch(bytes.toString(), /B_SPLINE_SURFACE/)
        assert.equal(bytes.toString().match(/= PLANE\(/g)?.length, 11)
      }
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

  const pi = Math.PI
  const tan = (a) => Math.tan((a * pi) / 180)
  const block = (w, d, h, t) => h * (w * d + (w + d) * t + (4 * t * t) / 3)
  const base = (angle = 10, h = 34) =>
    block(120, 82, h, -h * tan(angle)) +
    pi * (23 ** 2 * 8 - 13 ** 2 * (h + 8) - 4 * (8 ** 2 * 5 + 4.5 ** 2 * (h - 5)))
  const hub = (angle = 20) => {
    const r = 36 + 38 * tan(angle)
    return pi * ((38 * (36 ** 2 + 36 * r + r * r)) / 3 - 6 * 4.5 ** 2 * 38 - 12 ** 2 * 30 - 18 ** 2 * 8)
  }
  const open = async (name) => {
    await tree.getByText(name, { exact: true }).dblclick()
    await edit.locator('.draft-diagram').waitFor()
  }
  const angle = edit.getByRole('spinbutton', { name: '拔模角度' })
  const neutral = edit.getByLabel('中性面', { exact: true })
  const mode = (name) => edit.getByRole('button', { name, exact: true })
  const section = async (name) => {
    await mode('中心剖视').click()
    await edit.locator('.draft-diagram').waitFor()
    await page.mouse.move(975, 181)
    await shot(name)
  }
  const invalid = async (input, message) => {
    await angle.fill(input)
    await edit.locator('.error').filter({ hasText: message }).waitFor()
    assert.ok(await edit.locator('.primary').isDisabled())
  }
  await sample('拔模底座示例')
  await open('侧壁拔模')
  assert.equal(await neutral.inputValue(), '1/1/-1')
  await page.mouse.move(975, 181)
  await shot('drafted-base')
  await section('drafted-section')
  await edit.getByText('取消').click()
  await ready()
  await inspect(base(), 'drafted-base')
  await open('侧壁拔模')
  await invalid('0', '拔模角度')
  await invalid('55', '末端截面')
  await invalid('20', '安装沉孔')
  await angle.fill('6')
  await accept()
  await inspect(base(6))
  await tree.getByText('底座毛坯', { exact: true }).dblclick()
  await value('高度', 42)
  await accept()
  await inspect(base(6, 42))
  console.log('底座中性面、角度越界、沉孔干涉、改高度与定位凸台联动通过')
  await sample('锥形轮毂示例')
  await inspect(hub(), 'drafted-hub')
  await open('外圆拔模')
  assert.equal(await mode('向外扩张').getAttribute('aria-pressed'), 'true')
  await page.mouse.move(975, 181)
  await shot('drafted-hub')
  await section('hub-section')
  await angle.fill('12')
  await accept()
  await inspect(hub(12))
  await page.keyboard.press('Control+z')
  await ready()
  await inspect(hub())
  await page.keyboard.press('Control+y')
  await ready()
  await page.reload()
  await ready()
  assert.equal((await state()).features[1].p.angle, 12)
  await inspect(hub(12))
  console.log('圆锥面、沉台和六孔阵列、撤销重做与刷新恢复通过')
  await sample('新建零件')
  const ribbon = (txt) => page.locator('.ribbon').getByText(txt, { exact: true }).click()
  await ribbon('拔模')
  await t('拔模需要先创建实体').waitFor()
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

  await ribbon('拔模')
  await edit.locator('.draft-diagram').waitFor()
  assert.equal(await neutral.inputValue(), '1/1/1')
  await angle.fill('5')
  await accept()
  await inspect(block(100, 80, 30, -30 * tan(5)))
  await open('拔模1')
  await neutral.selectOption('1/2/-1')
  await mode('向外扩张').click()
  await angle.fill('4')
  await accept()
  await inspect(block(80, 30, 100, 100 * tan(4)))
  console.log('空白件点选中性面、切换到左表面和反向扩张通过')
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: '锥形轮毂.step', mimeType: 'model/step', buffer: hubStep })
  await click('导入为零件')
  await page.locator('.step-dialog').waitFor({ state: 'hidden' })
  await ready()
  assert.equal((await state()).features[0].kind, 'stepBase')
  await inspect(hub())
  console.log('锥形轮毂重新导入为单实体并再次导出通过')
  const undrafted = JSON.parse(
    await readFile(new URL('../examples/drafted-base.json', import.meta.url), 'utf8'),
  )
  undrafted.features.splice(1, 1)
  await page.locator('input[type=file]').setInputFiles({
    name: 'machined.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(undrafted)),
  })
  await tree.getByText('定位凸台').waitFor()
  await ready()
  const slider = page.getByRole('slider', { name: '特征历史' })
  await slider.press('Home')
  await slider.press('ArrowRight')
  await ready()
  await ribbon('拔模')
  await edit.locator('.draft-diagram').waitFor()
  assert.equal(await neutral.inputValue(), '1/1/-1')
  await angle.fill('20')
  await edit.locator('.primary').click()
  await edit.locator('.error').filter({ hasText: '安装沉孔' }).waitFor()
  assert.equal((await state()).features.length, 8)
  await angle.fill('10')
  const control = edit.getByRole('slider', { name: '调整拔模角度' })
  await control.press('ArrowRight')
  assert.equal(await angle.inputValue(), '10.1')
  await control.press('ArrowLeft')
  await accept()
  assert.equal((await state()).features[1].kind, 'draft')
  await click('回到末尾')
  await ready()
  await inspect(base())
  console.log('回退到毛坯、拦截沉孔越界、滑块调角、插入拔模并恢复后续加工通过')
  assert.equal(background, true)
  assert.deepEqual(errors, [])
} catch (e) {
  console.error((await page.locator('body').innerText()).slice(-850))
  await page.screenshot({ path: join(process.env.SOLID_SHOTS || tmpdir(), 'draft-failure.png') })
  throw e
} finally {
  await browser.close()
  await server.close()
}
