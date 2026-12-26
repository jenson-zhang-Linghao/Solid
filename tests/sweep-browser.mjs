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
  let exported
  const inspect = async (expected, name) => {
    await click('导出')
    await click('STEP 实体')
    const dialog = page.locator('.step-dialog')
    await dialog.locator('.step-data,.error').first().waitFor({ timeout: 20000 })
    assert.equal(await dialog.locator('.error').count(), 0, await dialog.innerText())
    const mass = parseFloat((await dialog.locator('.step-data b').nth(2).innerText()).replaceAll(',', ''))
    console.log('STEP', name ?? '参数修改后', mass, 'mm³')
    assert.ok(Math.abs(mass - expected) < 0.001, `expected ${expected}`)
    if (name) {
      const [dl] = await Promise.all([page.waitForEvent('download'), click('下载 STEP')])
      const bytes = await readFile(await dl.path())
      assert.match(bytes.toString(), /TOROIDAL_SURFACE/)
      if (name === 'serpentine') assert.match(bytes.toString(), /CYLINDRICAL_SURFACE/)
      exported = bytes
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

  const length = (pitch, bend) => 468 + 3 * pitch - 6 * bend * (2 - Math.PI / 2)
  await sample('蛇形换热管示例')
  await shot('serpentine')
  await inspect(28 * Math.PI * length(36, 16), 'serpentine')
  await tree.getByText('管路扫描').dblclick()
  await edit.locator('.sweep-report').waitFor()
  await shot('sweep-edit')
  await value('壁厚', 0)
  await edit.locator('.error').filter({ hasText: '壁厚' }).waitFor()
  await value('壁厚', 8)
  await edit.locator('.error').filter({ hasText: '壁厚' }).waitFor()
  await value('壁厚', 1.5)
  await value('弯曲半径', 20)
  await edit.locator('.error').filter({ hasText: '不够长' }).waitFor()
  await value('弯曲半径', 14)
  await value('外径', 14)
  await accept()
  await inspect(Math.PI * (49 - 5.5 ** 2) * length(36, 14))
  await tree.getByText('管路中心线').dblclick()
  await sk.getByText('完全定义').waitFor()
  const toggle = sk.locator('.sk-sweep')
  await toggle.click()
  assert.equal(await toggle.getAttribute('aria-pressed'), 'false')
  await toggle.click()
  await page.mouse.move(900, 100)
  await shot('sweep-path')
  await sk.locator('.sk-dim').filter({ hasText: '36' }).locator('text').click()
  await sk.locator('input[name=value]').fill('42')
  await sk.locator('input[name=value]').press('Enter')
  await tool('编辑扫描')
  await sk.waitFor({ state: 'hidden' })
  await accept()
  assert.equal((await state()).features.length, 2)
  await ready()
  await page.reload()
  await ready()
  await inspect(Math.PI * (49 - 5.5 ** 2) * length(42, 14))
  assert.equal((await state()).features[1].p.wall, 1.5)
  console.log('蛇形管精确回读、尺寸校验、草图联动与重开通过')
  await sample('新建零件')
  await page.locator('.ribbon').getByText('扫描', { exact: true }).click()
  await sk.waitFor()
  const box = await sk.locator('.sk-canvas').boundingBox()
  const scale = Math.min(box.width / 170, box.height / 112)
  const hit = (u, v) =>
    page.mouse.click(box.x + box.width / 2 + u * scale, box.y + box.height / 2 - v * scale)
  await hit(-40, -20)
  await hit(-40, 20)
  await hit(40, 20)
  await hit(40, -20)
  await page.keyboard.press('Escape')
  await tool('扫描')
  await edit.getByText('实心圆杆').click()
  await value('直径', 10)
  await value('弯曲半径', 10)
  await accept()
  await inspect(25 * Math.PI * (120 + 10 * Math.PI))
  await tree.getByText('扫描1', { exact: true }).dblclick()
  await edit.getByText('空心圆管').click()
  await value('壁厚', 1)
  await accept()
  await inspect(9 * Math.PI * (120 + 10 * Math.PI))
  await page.keyboard.press('Control+z')
  await ready()
  assert.equal((await state()).features[1].p.wall, 0)
  console.log('空白零件、直线连画、实心与空心转换、撤销通过')
  await sample('新建零件')
  await page.locator('.ribbon').getByText('扫描', { exact: true }).click()
  await tool('圆')
  await hit(0, 0)
  await hit(30, 0)
  await tool('扫描')
  await accept()
  const torus = 60 * Math.PI * 20 * Math.PI
  await inspect(torus, 'sweep-ring')
  if (process.env.SOLID_SHOTS)
    await writeFile(
      join(process.env.SOLID_SHOTS, 'sweep-ring.json'),
      JSON.stringify({ ...(await state()), name: '空心圆环' }, null, 2),
    )
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: '闭合环管.step', mimeType: 'model/step', buffer: exported })
  await click('导入为零件')
  await page.locator('.step-dialog').waitFor({ state: 'hidden' })
  await ready()
  await inspect(torus)
  console.log('闭合环形空腔、STEP 回读及导入为单一零件通过')
  const arc = {
    schemaVersion: 2,
    unit: 'mm',
    material: 1,
    name: '斜向圆弧管',
    features: [
      { id: 1, kind: 'plane', name: '斜面', p: { plane: 1, tilt: 38, azimuth: -40, offset: 10 } },
      {
        id: 2,
        kind: 'sketch',
        name: '相切路径',
        planeId: 1,
        p: { plane: 1, offset: 5 },
        sketch: {
          next: 8,
          points: { 1: [0, 0], 2: [40, 0], 3: [40, 30], 4: [55, 15] },
          curves: [
            { id: 5, type: 'line', a: 1, b: 2 },
            { id: 6, type: 'arc', a: 3, b: 2, via: 4 },
          ],
          rules: [],
        },
      },
      { id: 3, kind: 'sweep', name: '扫描管', sketchId: 2, p: { diameter: 12, wall: 2, bend: 15 } },
    ],
  }
  const upload = () =>
    page.locator('input[type=file]').setInputFiles({
      name: 'arc.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(arc)),
    })
  await upload()
  await tree.getByText('扫描管').waitFor()
  await ready()
  await inspect((40 + 15 * Math.PI) * 20 * Math.PI)
  console.log('倾斜面、反向绘制的相切圆弧扫描通过')
  assert.equal(background, true)
  assert.deepEqual(errors, [])
} catch (e) {
  console.error((await page.locator('body').innerText()).slice(-850))
  await page.screenshot({ path: join(process.env.SOLID_SHOTS || tmpdir(), 'sweep-failure.png') })
  throw e
} finally {
  await browser.close()
  await server.close()
}
