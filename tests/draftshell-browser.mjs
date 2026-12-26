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

  let sleeveStep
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
      assert.doesNotMatch(bytes.toString(), /B_SPLINE_SURFACE/)
      if (name === 'conical-sleeve') {
        sleeveStep = bytes
        assert.equal(bytes.toString().match(/CONICAL_SURFACE\(/g)?.length, 2)
        assert.equal(bytes.toString().match(/= PLANE\(/g)?.length, 2)
      } else {
        assert.match(bytes.toString(), /CYLINDRICAL_SURFACE/)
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

  const inset = (a, t) => t / Math.cos((a * pi) / 180)
  const housing = (a = 10, t = 3.5, b = 8) => {
    const k = tan(a),
      q = inset(a, t) - b * k
    const detail = b ? pi * (4 * 14 * (36 - 2.4 ** 2) - 2 * (36 * (b - 4) + 81 * 4)) : 0
    return block(116, 74, 40, k * 40) - block(116 - 2 * q, 74 - 2 * q, 40 - b, k * (40 - b)) + detail
  }
  const frustum = (r, s, h) => (pi * h * (r * r + r * s + s * s)) / 3
  const sleeve = (a = 18, t = 4, b = 0, sign = 1) => {
    const k = tan(a),
      r = 50 - 64 * k,
      q = inset(a, t)
    return (
      frustum(50, r, 64) - frustum(50 - q - (sign < 0 ? b * k : 0), r - q + (sign > 0 ? b * k : 0), 64 - b)
    )
  }
  const field = (name) => edit.getByRole('spinbutton', { name, exact: true })
  const mode = (name) => edit.getByRole('button', { name, exact: true })
  const diagram = edit.locator('.wall-diagram')
  const open = async (name) => {
    await tree.getByText(name, { exact: true }).dblclick()
    await diagram.waitFor()
    await page.mouse.move(975, 181)
  }
  const section = async (name) => {
    await mode('中心剖视').click()
    await diagram.waitFor()
    await shot(name)
  }
  const invalid = async (name, n, message) => {
    await field(name).fill(String(n))
    await edit.locator('.error').filter({ hasText: message }).waitFor()
    assert.ok(await edit.locator('.primary').isDisabled())
  }
  const row = async (label, expected) => {
    await edit
      .locator('.cut-inspector div')
      .filter({ hasText: label })
      .filter({ hasText: expected })
      .waitFor()
  }
  const fmt = (n) => String(+n.toFixed(3))
  await sample('斜壁仪表盒示例')
  await inspect(housing(), 'draft-case')
  await open('斜壁抽壳')
  await row('截面单侧厚度', fmt(inset(10, 3.5)))
  await row('内底净尺寸', fmt(116 - 2 * inset(10, 3.5) + 16 * tan(10)))
  await shot('draft-case')
  await section('draft-case-section')
  await invalid('底厚', 4, '内底沉孔')
  await field('底厚').fill('11')
  await field('法向壁厚').fill('4')
  await accept()
  await inspect(housing(10, 4, 11))
  await open('外壁拔模')
  await field('拔模角度').fill('15')
  await row('最小内腔', fmt(116 - 2 * inset(15, 4) + 22 * tan(15)))
  await accept()
  await inspect(housing(15, 4, 11))
  await open('斜壁抽壳')
  await mode('双端开口').click()
  await edit.locator('.shell-affected summary').filter({ hasText: '联动停用 7 项' }).waitFor()
  await accept()
  await inspect(housing(15, 4, 0))
  await page.reload()
  await ready()
  assert.equal(await tree.getByText('联动停用', { exact: true }).count(), 7)
  await open('斜壁抽壳')
  await mode('单端开口').click()
  assert.equal(await field('底厚').inputValue(), '11')
  await accept()
  await inspect(housing(15, 4, 11))
  console.log('仪表盒底厚、角度、沉孔和座柱恢复通过')
  await sample('锥形套筒示例')
  await inspect(sleeve(), 'conical-sleeve')
  await open('锥面抽壳')
  await row('上端内径', fmt(100 - 2 * inset(18, 4)))
  await row('下端内径', fmt(100 - 128 * tan(18) - 2 * inset(18, 4)))
  await row('抽壳壁厚极限', fmt((50 - 64 * tan(18)) * Math.cos(pi / 10)))
  await shot('conical-sleeve')
  await section('conical-section')
  await invalid('法向壁厚', 30, '另一端')
  await mode('单端开口').click()
  await field('法向壁厚').fill('4')
  await edit.getByLabel('独立底厚').check()
  await field('底厚').fill('10')
  await accept()
  await inspect(sleeve(18, 4, 10))
  await open('锥面抽壳')
  await edit.getByLabel('开口面', { exact: true }).selectOption('1/1/-1')
  await accept()
  await inspect(sleeve(18, 4, 10, -1))
  await open('锥度拔模')
  await invalid('拔模角度', 36, '开口处')
  await field('拔模角度').fill('24')
  await accept()
  await inspect(sleeve(24, 4, 10, -1))
  await page.keyboard.press('Control+z')
  await ready()
  await inspect(sleeve(18, 4, 10, -1))
  console.log('双锥面、小端拦截、反向开口、撤销通过')
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: '锥形套筒.step', mimeType: 'model/step', buffer: sleeveStep })
  await click('导入为零件')
  await page.locator('.step-dialog').waitFor({ state: 'hidden' })
  await ready()
  assert.equal((await state()).features[0].kind, 'stepBase')
  await inspect(sleeve())
  console.log('锥形套筒重新导入为单实体并再次导出通过')

  await sample('新建零件')
  const ribbon = (txt) => page.locator('.ribbon').getByText(txt, { exact: true }).click()
  await ribbon('拉伸凸台')
  await value('宽度', 100)
  await value('深度', 80)
  await value('高度', 40)
  await accept()
  await ribbon('拔模')
  await edit.getByLabel('中性面', { exact: true }).selectOption('1/2/1')
  await mode('向外扩张').click()
  await field('拔模角度').fill('5')
  await accept()
  await ribbon('抽壳')
  await diagram.waitFor()
  assert.equal(await edit.getByLabel('开口面', { exact: true }).inputValue(), '1/2/-1')
  await field('法向壁厚').fill('3')
  await accept()
  const q = inset(5, 3) - 3 * tan(5)
  await inspect(block(80, 40, 100, 100 * tan(5)) - block(80 - 2 * q, 40 - 2 * q, 97, 97 * tan(5)))
  console.log('空白工程侧向拔模、自动选大端和底厚跟随通过')
  assert.equal(background, true)
  assert.deepEqual(errors, [])
} catch (e) {
  console.error((await page.locator('body').innerText()).slice(-850))
  await page.screenshot({ path: join(process.env.SOLID_SHOTS || tmpdir(), 'draftshell-failure.png') })
  throw e
} finally {
  await browser.close()
  await server.close()
}
