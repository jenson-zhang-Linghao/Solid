import { readFile, writeFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import { preview } from 'vite'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
const server = await preview({ preview: { host: '127.0.0.1', port: 0, open: false } })
const browser = await chromium.launch({ channel: 'chrome' })
const page = await browser.newPage({ viewport: { width: 1400, height: 860 } })
page.setDefaultTimeout(4500)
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
    assert.ok(Math.abs(mass - expected) < 0.001, `expected ${expected}`)
    if (name) {
      const [dl] = await Promise.all([page.waitForEvent('download'), click('下载 STEP')])
      const bytes = await readFile(await dl.path())
      assert.match(bytes.toString(), /CYLINDRICAL_SURFACE/)
      if (process.env.SOLID_SHOTS) await writeFile(join(process.env.SOLID_SHOTS, name + '.step'), bytes)
    }
    await click('关闭')
  }
  const edit = page.locator('.editor')
  const tree = page.locator('.tree')
  const value = async (name, n) =>
    edit.locator('label').filter({ hasText: name }).locator('input[type=number]').fill(String(n))
  const dlg = page.locator('.projection-dialog')
  const choice = dlg.getByRole('combobox')
  const apply = () => dlg.locator('.primary').click()
  const saved = async (x, owner) => {
    await ready()
    await page.waitForFunction(
      ([x, owner]) => {
        const f = JSON.parse(localStorage.getItem('solid.v2')).features
        return f[3].p.x === x && (f[4].sketch.curves[0].sourceEdge?.owner ?? null) === owner
      },
      [x, owner],
    )
    const s = (await state()).features[4].sketch
    assert.equal(s.curves[1].r, 5)
    assert.equal(s.points[1][0], owner === 3 ? 23 : -23)
  }
  const originalVolume =
    96 * 50 * 10 + (14 ** 2 + 12 ** 2) * 8 * Math.PI - 4 ** 2 * 2 * Math.PI - 5 ** 2 * 18 * Math.PI
  // Common area of two discs with radii 14 and 4, center distance 13.
  const alpha = Math.acos((13 ** 2 + 14 ** 2 - 4 ** 2) / (2 * 13 * 14))
  const beta = Math.acos((13 ** 2 + 4 ** 2 - 14 ** 2) / (2 * 13 * 4))
  const notch = 14 ** 2 * alpha + 4 ** 2 * beta - 13 * 14 * Math.sin(alpha)
  await sample('双凸台定位板示例')
  await saved(-42, 2)
  await shot('locator-plate')
  await inspect(originalVolume, 'locator-plate')
  await tree.getByText('侧边避让孔').dblclick()
  await value('水平位置', -36)
  await click('修复投影关联')
  await dlg.getByText('失联', { exact: true }).waitFor()
  assert.equal(await dlg.locator('.primary').isDisabled(), true)
  await choice.selectOption('3/2/0')
  await shot('projection-repair')
  await page.keyboard.press('Escape')
  await dlg.waitFor({ state: 'hidden' })
  assert.equal(
    await edit.locator('label').filter({ hasText: '水平位置' }).locator('input').inputValue(),
    '-36',
  )
  assert.equal((await state()).features[3].p.x, -42)
  await click('修复投影关联')
  const rim = await dlg.locator('.pr-hit').first().boundingBox()
  await page.mouse.click(rim.x + rim.width / 2, rim.y + 1)
  await dlg.getByText('已重选').waitFor()
  await dlg.getByText('重置').click()
  assert.equal(await dlg.locator('.primary').isDisabled(), true)
  await choice.selectOption('3/2/0')
  await apply()
  await saved(-36, 3)
  await shot('locator-repaired')
  await inspect(originalVolume - notch * 8, 'locator-repaired')
  if (process.env.SOLID_SHOTS)
    await writeFile(
      join(process.env.SOLID_SHOTS, 'locator-repaired.json'),
      JSON.stringify({ ...(await state()), name: '定位板 · 右侧定位孔' }, null, 2),
    )
  await page.keyboard.press('Control+z')
  await saved(-42, 2)
  await page.keyboard.press('Control+Shift+z')
  await saved(-36, 3)
  await page.reload()
  await saved(-36, 3)
  console.log('源边消失、取消、重选、整次撤销与重做、刷新、STEP 回读通过')
  await sample('双凸台定位板示例')
  await tree.getByText('定位孔草图').dblclick()
  await sk.locator('.sk-entity').first().click()
  await tool('重选源边')
  await choice.selectOption('3/2/0')
  await apply()
  await sk.getByTitle('撤销草图操作').click()
  await sk.getByTitle('重做草图操作').click()
  await tool('完成草图')
  await saved(-42, 3)
  console.log('主动重选源边、草图撤销与重做通过')
  const input = JSON.parse(await readFile(new URL('../examples/locator-plate.json', import.meta.url), 'utf8'))
  input.features[3].p.x = -36
  const open = () =>
    page.locator('input[type=file]').setInputFiles({
      name: 'broken.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(input)),
    })
  await open()
  await dlg.getByText('取消').click()
  await saved(-42, 3)
  await open()
  await choice.selectOption('detach')
  await apply()
  await saved(-36, null)
  await inspect(originalVolume - notch * 8)
  // A file may have multiple missing owner references. No intermediate candidate
  // should make it into autosave, even after completing the first dialog.
  // A physically split edge earlier in history takes priority over a later missing owner.
  const extra = { ...structuredClone(input.features[4]), name: '丢失源特征', id: 7 }
  extra.sketch.curves[0].sourceEdge.owner = 88
  input.features.splice(5, 0, extra)
  await open()
  await dlg.getByText('定位孔草图', { exact: true }).waitFor()
  await choice.selectOption('3/2/0')
  await apply()
  await dlg.getByText('丢失源特征', { exact: true }).waitFor()
  await dlg.getByText('取消').click()
  await saved(-36, null)
  input.features.splice(5, 1)
  input.features.splice(1, 1)
  input.features.splice(4, 0, { ...structuredClone(input.features[3]), name: '第二处失联', id: 7 })
  await open()
  await choice.selectOption('3/2/0')
  await apply()
  await dlg.getByText('第二处失联', { exact: true }).waitFor()
  await dlg.getByText('取消').click()
  await saved(-36, null)
  await open()
  await choice.selectOption('3/2/0')
  await apply()
  await dlg.getByText('第二处失联', { exact: true }).waitFor()
  await choice.selectOption('detach')
  await apply()
  await dlg.waitFor({ state: 'hidden' })
  await ready()
  assert.equal((await state()).features[3].sketch.curves[0].sourceEdge.owner, 3)
  assert.equal((await state()).features[4].sketch.curves[0].sourceEdge, undefined)
  await page.keyboard.press('Control+z')
  await saved(-36, null)
  input.features.splice(4, 1)
  input.features[4].loops = [999]
  await open()
  await choice.selectOption('3/2/0')
  await apply()
  await dlg
    .getByRole('status')
    .filter({ hasText: /轮廓|闭环/ })
    .waitFor()
  await dlg.getByText('取消').click()
  await saved(-36, null)
  console.log('删除的源特征、连续失联、后续重建失败与原工程保护通过')
  await sample('双凸台定位板示例')
  const slider = page.getByRole('slider', { name: '特征历史' })
  await slider.press('ArrowLeft')
  await slider.press('ArrowLeft')
  await ready()
  assert.equal(await page.locator('.later-row').count(), 2)
  await tree.getByText('侧边避让孔').dblclick()
  await value('水平位置', -36)
  await edit.locator('.primary').click()
  await choice.selectOption('3/2/0')
  await apply()
  await saved(-36, 3)
  assert.equal(await page.locator('.later-row').count(), 2)
  await click('回到末尾')
  await ready()
  await page.keyboard.press('Control+z')
  await saved(-42, 2)
  console.log('历史回退后修复、恢复末尾及撤销通过')
  const lines = await readFile(new URL('../examples/linked-plate.json', import.meta.url))
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: 'linked.json', mimeType: 'application/json', buffer: lines })
  await tree.getByText('草图2').dblclick()
  await sk.locator('.sk-entity').first().click()
  await tool('重选源边')
  const lower = dlg.locator('.pr-hit').filter({ hasText: '下 · 前' }).first()
  const edge = await lower.boundingBox()
  await page.mouse.click(edge.x + edge.width / 2, edge.y + edge.height / 2)
  await dlg
    .locator('.pr-overlap')
    .getByText(/下 · 前/)
    .click()
  await apply()
  await tool('完成草图')
  await sk.waitFor({ state: 'hidden' })
  await ready()
  assert.equal((await state()).features[4].sketch.curves[0].sourceEdge.a, -2)
  console.log('投影重合时明确选择下侧源边通过')
  assert.equal(background, true)
  assert.deepEqual(errors, [])
  console.log('修复外部工程、取消保护、解除关联保留原坐标通过')
} catch (e) {
  console.error((await page.locator('body').innerText()).slice(-850))
  await page.screenshot({ path: join(process.env.SOLID_SHOTS || tmpdir(), 'repair-failure.png') })
  throw e
} finally {
  await browser.close()
  await server.close()
}
