import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { preview } from 'vite'

const server = await preview({ preview: { host: '127.0.0.1', port: 0, open: false } })
const browser = await chromium.launch({ channel: 'chrome' })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
page.setDefaultTimeout(9000)
const errors = []
page.on('pageerror', (e) => {
  errors.push(e.message)
  console.error(e.message)
})
const t = (text) => page.getByText(text, { exact: true }).first()
const click = (text) => t(text).click()
const tree = page.locator('.tree')
const sketch = page.locator('.sk-editor')
const ready = () => page.locator('footer').filter({ hasText: '就绪' }).waitFor()
const loadExample = async (name) => {
  await click('文件')
  await click(name)
  await click('确定')
  await ready()
}
const saved = (wait) => page.waitForFunction(wait)
const params = page.locator('.parameter-design')
const openParams = async () => {
  await click('文件')
  await click('参数与配置')
}
async function exportStep() {
  await click('导出')
  await click('STEP 实体')
  const dialog = page.locator('.step-dialog')
  await dialog.locator('.step-data,.error').first().waitFor({ timeout: 25000 })
  assert.equal(await dialog.locator('.error').count(), 0, await dialog.innerText())
  const [dl] = await Promise.all([page.waitForEvent('download'), click('下载 STEP')])
  const text = await readFile(await dl.path(), 'utf8')
  await click('关闭')
  return text
}
async function point(u, v) {
  const box = await sketch.locator('.sk-canvas').boundingBox()
  const k = Math.min(box.width / 170, box.height / 112)
  await page.mouse.click(box.x + box.width / 2 + u * k, box.y + box.height / 2 - v * k)
}
try {
  await page.goto(server.resolvedUrls.local[0])
  await ready()
  await loadExample('椭圆孔与样条端盖示例')
  const step = await exportStep()
  assert.match(step, /ELLIPSE\(/)
  assert.match(step, /B_SPLINE_CURVE_WITH_KNOTS\(|BEZIER_CURVE\(/)
  console.log('椭圆、三次样条正规曲线通过 STEP 写出与内核回读')

  await loadExample('新建零件')
  await page.locator('.blank button').click()
  await sketch.getByText('矩形', { exact: true }).click()
  await point(-22, -16)
  await point(22, 16)
  await sketch.getByText('选择', { exact: true }).click()
  await sketch.locator('.sk-entity').first().click()
  await sketch.getByText('等距偏移', { exact: true }).click()
  await sketch.getByLabel('草图编辑尺寸').fill('4')
  await sketch.getByText('应用等距偏移', { exact: true }).click()
  assert.equal(await sketch.locator('.sk-entity').count(), 8)
  await sketch.getByTitle('撤销草图操作').click()
  assert.equal(await sketch.locator('.sk-entity').count(), 4)
  await sketch.locator('.sk-entity').nth(0).click()
  await sketch
    .locator('.sk-entity')
    .nth(1)
    .click({ modifiers: ['Shift'] })
  await sketch.getByText('夹角', { exact: true }).click()
  await sketch.getByLabel('尺寸值').fill('45')
  await sketch.getByText('确定', { exact: true }).click()
  await sketch.getByText(/约束冲突/).waitFor()
  await sketch.getByRole('button', { name: '取消', exact: true }).last().click()
  assert.equal(await sketch.locator('.sk-entity').count(), 4)
  await sketch.getByText('完成草图', { exact: true }).click()
  await ready()
  console.log('夹角冲突保护、偏移轮廓与草图撤销通过')

  const stock = JSON.parse(await readFile('examples/drafted-base.json', 'utf8'))
  stock.features = stock.features.slice(0, 2)
  stock.name = '斜面操作验证'
  await page.locator('input[type=file]').setInputFiles({
    name: 'slope.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(stock)),
  })
  await tree.getByText(stock.name, { exact: true }).waitFor()
  await ready()
  await page.keyboard.press('Space')
  await click('前视视图')
  const vp = await page.locator('.viewport').boundingBox()
  await page.getByTitle('只选择面').click()
  await page.mouse.click(vp.x + vp.width * 0.52, vp.y + vp.height * 0.54)
  await click('面上草绘')
  await sketch.getByText(/斜面/).first().waitFor()
  await sketch.getByText('圆', { exact: true }).click()
  await point(0, 17)
  await point(4, 17)
  await sketch.getByText('完成草图', { exact: true }).click()
  await ready()
  await saved(() =>
    JSON.parse(localStorage.getItem('solid.v2')).features.some((f) => f.sketch && f.face?.surface),
  )
  await page.getByTitle('只选择面').click()
  await page.mouse.click(vp.x + vp.width * 0.55, vp.y + vp.height * 0.53)
  await page.locator('.selection').getByText('孔向导', { exact: true }).click()
  const tool = page.locator('.editor')
  await tool.locator('.primary').click()
  await ready()
  await saved(() =>
    JSON.parse(localStorage.getItem('solid.v2')).features.some((f) => f.kind === 'drill' && f.face?.surface),
  )
  assert.match(await exportStep(), /CYLINDRICAL_SURFACE/)
  console.log('直接选择斜面草绘、孔向导与 STEP 回读通过')

  await loadExample('参数化双规格安装座示例')
  await openParams()
  await params.getByLabel('变量方程式 1').fill('8')
  await params.getByRole('button', { name: '应用并重建' }).click()
  await ready()
  await saved(() => {
    const f = JSON.parse(localStorage.getItem('solid.v2')).features
    return f[0].p.h === 8 && f[1].p.h === 16 && f[1].p.offset === 8
  })
  await openParams()
  await params.getByRole('button', { name: '配置与设计表' }).click()
  await params.getByLabel('当前配置').selectOption('窄型')
  await params.getByRole('button', { name: '应用并重建' }).click()
  await ready()
  await saved(() => {
    const p = JSON.parse(localStorage.getItem('solid.v2'))
    return p.designTable.active === '窄型' && p.features[0].p.w === 78 && p.features[1].off
  })
  await page.reload()
  await ready()
  await openParams()
  await params.getByRole('button', { name: '配置与设计表' }).click()
  assert.equal(await params.getByLabel('当前配置').inputValue(), '窄型')
  await params.getByLabel('当前配置').selectOption('标准')
  await params.getByRole('button', { name: '应用并重建' }).click()
  await ready()
  await saved(() => {
    const p = JSON.parse(localStorage.getItem('solid.v2'))
    return p.designTable.active === '标准' && p.features[0].p.w === 100 && !p.features[1].off
  })
  assert.deepEqual(errors, [])
  console.log('全局变量驱动两处尺寸、配置切换、压缩状态及保存重开通过')
} catch (e) {
  if (process.env.SOLID_SHOTS)
    await page.screenshot({ path: process.env.SOLID_SHOTS + '/parametric-failure.png' })
  console.log((await page.locator('body').innerText()).slice(-1150))
  throw e
} finally {
  await browser.close()
  await server.close()
}
