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

  let capStep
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
      if (name === 'cylinder-cap') capStep = bytes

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

  const enclosure = (w = 132, h = 38, t = 3, r = 10) =>
    (w * 86 - (4 - pi) * r * r) * h -
    ((w - 2 * t) * (86 - 2 * t) - (4 - pi) * (r - t) ** 2) * (h - t) +
    4 * 11 * pi * (36 - 2.4 ** 2) -
    7 * t * 3.5 ** 2 * pi
  const cap = (r = 46, t = 4) =>
    pi * (r * r * 28 - (r - t) ** 2 * (28 - t) - 6 * 3.5 ** 2 * t + (14 ** 2 - 8 ** 2) * 10)
  const section = async (name) => {
    await edit.getByText('中心剖视').click()
    await edit.locator('.wall-diagram').waitFor()
    await page.mouse.move(970, 180)
    await shot(name)
  }
  await sample('仪表盒示例')
  await shot('instrument-case')
  await inspect(enclosure(), 'instrument-case')
  await open('盒体抽壳')
  await page.mouse.move(970, 180)
  await shot('case-shell')
  await section('case-section')
  await value('壁厚', 38)
  await edit.locator('.error').filter({ hasText: '壁厚' }).waitFor()
  assert.ok(await edit.locator('.primary').isDisabled())
  await value('壁厚', 5)
  await edit.getByText('122 × 76 mm').waitFor()
  await accept()
  await inspect(enclosure(132, 38, 5))
  await tree.getByText('盒体外形', { exact: true }).dblclick()
  await value('宽度', 144)
  await value('高度', 48)
  await accept()
  await tree.getByText('四角圆角', { exact: true }).dblclick()
  await value('半径', 12)
  await accept()
  await page.reload()
  await ready()
  await inspect(enclosure(144, 48, 5, 12))
  console.log('仪表盒内底座柱、通风孔、圆角、壁厚、外形修改和重开通过')
  await sample('圆筒盖示例')
  await inspect(cap(), 'cylinder-cap')
  await open('端面抽壳')
  await section('cap-section')
  await edit.getByLabel('开口面').selectOption('1/1/-1')
  await edit.locator('.error').filter({ hasText: '内底面已改变' }).waitFor()
  assert.ok(await edit.locator('.primary').isDisabled())
  await edit.getByLabel('开口面').selectOption('1/1/1')
  await value('壁厚', 6)
  await accept()
  await inspect(cap(46, 6))
  await tree.getByText('端面抽壳', { exact: true }).click()
  await page.getByTitle('压缩特征', { exact: true }).click()
  await t('联动停用').waitFor()
  await ready()
  await inspect(pi * 46 ** 2 * 28)
  await page.keyboard.press('Control+z')
  await ready()
  await inspect(cap(46, 6))
  console.log('圆柱端面抽壳、六孔阵列与座柱联动、压缩和撤销通过')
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
  await ribbon('抽壳')

  const opening = edit.getByLabel('开口面')
  assert.equal(await opening.inputValue(), '1/1/1')
  await value('壁厚', 4)
  await accept()
  await inspect(240000 - 92 * 72 * 26)
  await open('抽壳1')
  await opening.selectOption('1/0/-1')
  await accept()
  await inspect(240000 - 92 * 22 * 76)
  await open('抽壳1')
  await opening.selectOption('1/1/1')
  await edit.getByText('正视开口').click()
  await accept()
  await ready()
  await page.mouse.click(view.x + view.width / 2, view.y + view.height * 0.474)
  await t('面上草绘').waitFor()
  await ribbon('孔向导')
  await value('孔径', 8)
  await accept()
  const doc = await state()
  assert.equal(doc.features.at(-1).face.owner, 2)
  await inspect(240000 - 92 * 72 * 26 - 64 * pi)
  console.log('空白零件、选面抽壳、切换开口和内底面打孔通过')
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: '圆筒盖.step', mimeType: 'model/step', buffer: capStep })
  await click('导入为零件')
  await page.locator('.step-dialog').waitFor({ state: 'hidden' })
  await ready()
  assert.equal((await state()).features[0].kind, 'stepBase')
  await inspect(cap())
  console.log('重新导入圆筒盖为单实体并再次导出通过')
  const upload = async (features, name) => {
    await page.locator('input[type=file]').setInputFiles({
      name: 'shell.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ ...doc, name, nextId: 10, features })),
    })
    await tree.getByText(name, { exact: true }).first().waitFor()
    await ready()
  }
  const [stock, shell] = doc.features
  await upload([stock, { id: 4, kind: 'round', name: '四角圆角', p: { r: 9 } }, shell], '圆角盒')
  await inspect((8000 - (4 - pi) * 81) * 30 - (92 * 72 - (4 - pi) * 25) * 26)
  const path = {
    id: 4,
    name: '圆形截面',
    kind: 'sketch',
    p: { plane: 2, offset: 9 },
    sketch: { next: 3, points: { 1: [12, -7] }, curves: [{ id: 2, type: 'circle', a: 1, r: 24 }], rules: [] },
  }
  await upload(
    [
      path,
      { id: 1, name: '反向圆柱', kind: 'profileBoss', sketchId: 4, reverse: true, p: { h: 35 } },
      { ...shell, p: { plane: 2, wall: 3 }, face: { owner: 1, sign: -1 } },
    ],
    '反向抽壳',
  )
  await inspect(pi * (24 ** 2 * 35 - 21 ** 2 * 32))
  console.log('整组圆角、偏心草图反向拉伸及负方向端面开口通过')
  assert.equal(background, true)
  assert.deepEqual(errors, [])
} catch (e) {
  console.error((await page.locator('body').innerText()).slice(-850))
  await page.screenshot({ path: join(process.env.SOLID_SHOTS || tmpdir(), 'shell-failure.png') })
  throw e
} finally {
  await browser.close()
  await server.close()
}
