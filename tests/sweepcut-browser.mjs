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

  let channelStep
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
      if (name === 'channel-block') channelStep = bytes
      assert.match(bytes.toString(), /TOROIDAL_SURFACE/)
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
    await edit.locator('.cut-inspector').filter({ hasText: 'mm³' }).waitFor()
  }

  const pi = Math.PI
  const loss = 2 - pi / 2
  const stock = (h) => (164 * 112 - 81 * (4 - pi)) * h - 4 * pi * (3.5 ** 2 * (h - 5) + 6 ** 2 * 5)
  const plate = (width = 5, depth = 3, r = 5, h = 18, route = 304) =>
    stock(h) - (404 - 56 * loss) * width * depth - ((route - 48 * loss) * pi * r * r) / 2
  const block = (r = 6, count = 3) => (148 * 90 - 81 * (4 - pi)) * 24 - count * (170 - 24 * loss) * pi * r * r
  const section = async (name) => {
    await edit.getByText('横向剖视', { exact: true }).click()
    await edit.locator('.cut-inspector').filter({ hasText: 'mm³' }).waitFor()
    await page.mouse.move(880, 190)
    await shot(name)
  }
  await sample('流道密封板示例')
  await shot('seal-plate')
  await inspect(plate(), 'seal-plate')
  await open('周边密封槽')
  await shot('seal-groove')
  await section('seal-section')
  await value('槽深', 5)
  await value('槽宽', 6)
  await accept()
  await inspect(plate(6, 5))
  await open('圆底流道')
  await value('弯曲半径', 15)
  await edit.locator('.error').filter({ hasText: '不够长' }).waitFor()
  await value('弯曲半径', 12)
  await value('截面直径', 8)
  await accept()
  await inspect(plate(6, 5, 4))
  await tree.getByText('蛇形路径', { exact: true }).dblclick()
  await sk.getByText('完全定义').waitFor()
  await sk.locator('.sk-dim').filter({ hasText: '84' }).locator('text').first().click()
  await sk.locator('input[name=value]').fill('82')
  await sk.locator('input[name=value]').press('Enter')
  await tool('编辑扫描切除')
  await sk.waitFor({ state: 'hidden' })
  await accept()
  await tree.getByText('安装底板', { exact: true }).dblclick()
  await value('高度', 24)
  await accept()
  await page.reload()
  await ready()
  assert.equal((await state()).features.length, 10)
  await inspect(plate(6, 5, 4, 24, 302))
  console.log('面上流道、矩形密封槽、改尺寸、路径草图和板厚联动及重开通过')
  await sample('回流通道块示例')
  await shot('channel-block')
  await inspect(block(), 'channel-block')
  await open('回流通道')
  await section('channel-section')
  await edit.getByText('平行剖视', { exact: true }).click()
  await edit.locator('.cut-inspector').filter({ hasText: 'mm³' }).waitFor()
  assert.equal(await edit.getByText('平行剖视', { exact: true }).getAttribute('aria-pressed'), 'true')
  assert.equal(await edit.getByText('横向剖视', { exact: true }).getAttribute('aria-pressed'), 'false')
  await page.mouse.move(880, 190)
  await shot('channel-parallel')
  await value('中心偏移', 6)
  await edit.locator('.error').filter({ hasText: '零厚度' }).waitFor()
  await value('中心偏移', 40)
  await edit.locator('.error').filter({ hasText: '未切入' }).waitFor()
  assert.ok(await edit.locator('.primary').isDisabled())
  await value('中心偏移', 10)
  await value('截面直径', 10)
  await accept()
  await inspect(block(5))
  await tree.getByText('回流路径', { exact: true }).click()
  await page.getByTitle('压缩特征', { exact: true }).click()
  await t('联动停用').waitFor()
  await ready()
  await inspect(block(5, 0))
  await page.keyboard.press('Control+z')
  await ready()
  await inspect(block(5))
  console.log('板内通道、阵列联动、未切入保护、压缩与撤销通过')
  await sample('新建零件')
  const ribbon = (txt) => page.locator('.ribbon').getByText(txt, { exact: true }).click()
  await ribbon('扫描切除')
  await t('扫描切除需要先创建实体').waitFor()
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
  await ribbon('扫描切除')

  await sk.getByText('预览切除', { exact: true }).waitFor()
  const b = await sk.locator('.sk-canvas').boundingBox()
  const scale = Math.min(b.width / 170, b.height / 112)
  for (const x of [-30, 30]) await page.mouse.click(b.x + b.width / 2 + scale * x, b.y + b.height / 2)
  await page.keyboard.press('Escape')
  await tool('预览切除')
  await edit.locator('.cut-inspector').filter({ hasText: 'mm³' }).waitFor()
  await accept()
  const doc = await state()
  assert.equal(doc.features.at(-1).kind, 'sweepCut')
  assert.equal(doc.features.at(-1).baseId, 1)
  await inspect(240000 - 60 * 8 * pi)
  await open('扫描切除1')
  await value('中心偏移', -3)
  await edit.locator('.error').filter({ hasText: '不能为负' }).waitFor()
  await edit.getByText('矩形截面').click()
  await value('槽深', 6)
  await value('槽宽', 12)
  await accept()
  await inspect(240000 - 60 * 6 * 12)
  console.log('空白零件选面、绘制路径、圆形与矩形截面切换通过')
  const upload = async (name, sketch) => {
    doc.features[1].sketch = sketch
    doc.features[2].name = name
    await page.locator('input[type=file]').setInputFiles({
      name: 'scan.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(doc)),
    })
    await tree.getByText(name, { exact: true }).waitFor()
    await ready()
  }
  await upload('环形密封槽', {
    next: 3,
    points: { 1: [0, 0] },
    curves: [{ id: 2, type: 'circle', a: 1, r: 22 }],
    rules: [],
  })
  await inspect(240000 - 44 * pi * 8 * pi)
  await open('环形密封槽')
  await edit.getByText('矩形截面').click()
  await accept()
  await inspect(240000 - 44 * pi * 8 * 4)
  await upload('相切弯槽', {
    next: 8,
    points: { 1: [-32, -15], 2: [8, -15], 3: [8, 15], 4: [23, 0] },
    curves: [
      { id: 5, type: 'line', a: 1, b: 2 },
      { id: 6, type: 'arc', a: 3, b: 2, via: 4 },
    ],
    rules: [],
  })
  await inspect(240000 - (40 + 15 * pi) * 8 * pi)
  console.log('圆环路径双截面和反向绘制的相切圆弧通过')
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: '回流通道块.step', mimeType: 'model/step', buffer: channelStep })
  await click('导入为零件')
  await page.locator('.step-dialog').waitFor({ state: 'hidden' })
  await ready()
  assert.equal((await state()).features[0].kind, 'stepBase')
  await inspect(block())
  console.log('重新导入回流通道块 STEP 为单实体并再次导出通过')
  assert.equal(background, true)
  assert.deepEqual(errors, [])
} catch (e) {
  console.error((await page.locator('body').innerText()).slice(-850))
  await page.screenshot({ path: join(process.env.SOLID_SHOTS || tmpdir(), 'sweepcut-failure.png') })
  throw e
} finally {
  await browser.close()
  await server.close()
}
