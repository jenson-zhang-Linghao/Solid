import { chromium } from 'playwright-core'
import { preview } from 'vite'
import { readFile, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const server = await preview({ preview: { host: '127.0.0.1', port: 0, open: false } })
const save = async (name, data) => {
  if (process.env.SOLID_SHOTS) await writeFile(join(process.env.SOLID_SHOTS, name + '.png'), data)
}
try {
  for (const fallback of [false, true]) {
    const browser = await chromium.launch({
      channel: 'chrome',
      args: fallback ? ['--enable-unsafe-swiftshader'] : [],
    })
    const page = await browser.newPage({ viewport: { width: 1400, height: 860 } })
    const errors = []
    page.on('pageerror', (err) => {
      console.log(err.message.slice(0, 400))
      errors.push(err.message.slice(0, 400))
    })
    page.on('console', (msg) => {
      if (['error', 'warning'].includes(msg.type())) console.log(msg.text().slice(0, 230))
      if (msg.type() === 'error') errors.push(msg.text().slice(0, 250))
    })
    if (fallback)
      await page.addInitScript(() => Object.defineProperty(navigator, 'gpu', { value: undefined }))
    page.setDefaultTimeout(9500)
    const driver = fallback ? 'WebGL 2' : 'WebGPU'
    const click = (name) => page.getByText(name, { exact: true }).first().click()
    const ready = () => page.locator('footer').filter({ hasText: '就绪' }).waitFor()
    const studio = page.locator('.photo-dialog')
    const opened = async () => {
      await studio.getByText(driver, { exact: true }).waitFor()
      await page.waitForTimeout(400)
    }
    const get = () => page.evaluate(() => localStorage.getItem('solid.v2'))
    const shot = async (name) => {
      if (fallback) return
      await page.waitForTimeout(300)
      await save(name, await page.screenshot())
    }
    async function png(w, h, transparent, name) {
      const [file] = await Promise.all([page.waitForEvent('download'), click('导出 PNG')])
      const bytes = await readFile(await file.path())
      assert.equal(bytes.readUInt32BE(16), w)
      assert.equal(bytes.readUInt32BE(20), h)
      const stats = await page.evaluate(async (data) => {
        const im = new Image()
        im.src = 'data:image/png;base64,' + data
        await im.decode()
        const canvas = document.createElement('canvas')
        canvas.width = 128
        canvas.height = 128
        const ctx = canvas.getContext('2d')
        ctx.drawImage(im, 0, 0, 128, 128)
        const pix = ctx.getImageData(0, 0, 128, 128).data
        let opaque = 0,
          shaded = 0,
          clear = 0
        for (let i = 0; i < pix.length; i += 4) {
          if (pix[i + 3] === 0) clear++
          if (pix[i + 3] === 255) opaque++
          if (pix[i + 3] === 255 && pix[i + 1] < 160) shaded++
        }
        return { opaque, shaded, clear, corner: [...pix.slice(0, 4)] }
      }, bytes.toString('base64'))
      console.log(driver, w, h, name, stats)
      if (!fallback) await save(name, bytes)
      assert.ok(stats.opaque > 1000 && stats.shaded > 400, 'expected visible shaded part')
      if (transparent) assert.ok(stats.clear > 3000 && stats.corner[3] === 0)
      else assert.equal(stats.opaque, 128 * 128)
      return bytes
    }
    try {
      await page.goto(process.env.SOLID_URL || server.resolvedUrls.local[0])
      await page.getByText(driver, { exact: true }).waitFor()
      await click('文件')
      await click('柱筋联动圆盖示例')
      await click('确定')
      await ready()
      const initial = await get()
      await click('视图')
      await click('渲染工作室')
      await opened()
      await shot('studio-open')
      await studio.getByLabel('图片分辨率').selectOption('1024')
      const original = await png(1024, 768, false, 'studio-silver')
      await studio.getByRole('slider', { name: '主光角度' }).press('End')
      await studio.getByLabel('粗糙度').press('Home')
      const adjusted = await png(1024, 768, false, 'studio-adjusted')
      assert.ok(!original.equals(adjusted))
      await click('重置外观')
      assert.equal(await studio.getByLabel('主光角度').inputValue(), '-35')
      assert.equal(await studio.getByLabel('粗糙度').inputValue(), '39')
      await click('黄铜')
      await click('深空蓝')
      const box = await studio.locator('.photo-surface').boundingBox()
      const x = box.x + box.width / 2,
        y = box.y + box.height / 2
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.mouse.move(x - 22, y + 55, { steps: 5 })
      await page.mouse.up()
      await studio.getByTitle('适应画幅').click()
      await page.mouse.move(30, 40)
      await shot('studio-brass')
      const styled = await png(1024, 768, false, 'studio-gold')
      assert.ok(!styled.equals(original))
      await click('透明')
      await click('1∶1')
      await studio.getByLabel('图片分辨率').selectOption('2048')
      await page.waitForTimeout(200)
      assert.ok(await studio.getByLabel('阴影').isDisabled())
      await png(2048, 2048, true, 'studio-alpha')
      await click('纯白')
      await click('16∶9')
      await studio.getByLabel('图片分辨率').selectOption(fallback ? '1024' : '4096')
      await page.waitForTimeout(200)
      await png(fallback ? 1024 : 4096, fallback ? 576 : 2304, false, 'studio-wide')
      await page.keyboard.press('Escape')
      await studio.waitFor({ state: 'hidden' })
      assert.equal(await get(), initial)
      await click('导出')
      await click('产品图 PNG')
      await opened()
      await click('3∶4')
      await studio.getByLabel('图片分辨率').selectOption('1024')
      await page.waitForTimeout(200)
      await png(768, 1024, false, 'studio-tall')
      await studio.getByLabel('关闭').click()
      assert.equal(await get(), initial)
      await page.locator('.ribbon').getByText('剖面视图', { exact: true }).click()
      await ready()
      await click('渲染工作室')
      await opened()
      await studio.getByText('柱筋联动圆盖 · 剖视', { exact: true }).waitFor()
      await studio.getByLabel('图片分辨率').selectOption('1024')
      await click('钛灰')
      await click('透明')
      await png(1024, 768, true, 'studio-cut')
      await page.setViewportSize({ width: 650, height: 800 })
      await page.waitForTimeout(200)
      assert.ok(
        await studio.evaluate(
          (d) => d.scrollWidth <= d.clientWidth + 1 && d.scrollHeight <= d.clientHeight + 1,
        ),
      )
      await studio.getByLabel('关闭').click()
      assert.equal(await get(), initial)
      assert.deepEqual(errors, [])
      console.log(driver, 'studio OK')
    } catch (e) {
      console.log((await page.locator('body').innerText()).slice(-460))
      await page.screenshot({ path: join(process.env.SOLID_SHOTS || tmpdir(), 'studio-error.png') })
      throw e
    } finally {
      await browser.close()
    }
  }
} finally {
  await server.close()
}
