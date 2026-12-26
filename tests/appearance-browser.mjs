import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import { preview } from 'vite'

const server = await preview({ preview: { host: '127.0.0.1', port: 0 } })
const fixture = {
  schemaVersion: 2,
  unit: 'mm',
  name: '渲染验收块',
  material: 0,
  features: [{ id: 1, name: '长方体', kind: 'base', p: { w: 110, d: 85, h: 52 } }],
}
try {
  for (const fallback of [false, true]) {
    const browser = await chromium.launch({
      channel: 'chrome',
      args: fallback ? ['--enable-unsafe-swiftshader'] : [],
    })
    try {
      const driver = fallback ? 'WebGL 2' : 'WebGPU'
      const page = await browser.newPage({ viewport: { width: 1450, height: 900 } })
      if (fallback)
        await page.addInitScript(() => Object.defineProperty(navigator, 'gpu', { value: undefined }))
      page.setDefaultTimeout(12000)
      const errors = []
      page.on('pageerror', (error) => errors.push(error.message))
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text().slice(0, 600))
      })
      const available = () => page.locator('footer').filter({ hasText: '就绪' }).waitFor()
      const studio = page.getByRole('dialog', { name: '渲染工作室' })
      const control = (name) => studio.getByLabel(name, { exact: true })
      const press = (name, root = studio) => root.getByRole('button', { name, exact: true }).first().click()
      const state = () => page.evaluate(() => JSON.parse(localStorage.getItem('solid.v2')))
      const open = async () => {
        await press('视图', page)
        await press('渲染工作室', page)
        await studio.getByText(driver, { exact: true }).waitFor()
      }
      const close = async () => {
        await studio.getByLabel('关闭').click()
        await studio.waitFor({ state: 'hidden' })
      }
      const importFile = async (buffer) => {
        await page.locator('input[type=file]').setInputFiles({
          name: 'appearance-test.json',
          mimeType: 'application/json',
          buffer,
        })
        await page.locator('.tree').getByText(fixture.name, { exact: true }).waitFor()
        await available()
        await page.getByTitle('已保存到本机').waitFor()
      }
      async function download(name, root = studio) {
        const [event] = await Promise.all([page.waitForEvent('download'), press(name, root)])
        return readFile(await event.path())
      }
      async function pixels(data) {
        return page.evaluate(async (encoded) => {
          const img = new Image()
          img.src = 'data:image/png;base64,' + encoded
          await img.decode()
          const canvas = document.createElement('canvas')
          canvas.width = 144
          canvas.height = 108
          const context = canvas.getContext('2d')
          context.drawImage(img, 0, 0, 144, 108)
          const rgba = context.getImageData(0, 0, 144, 108).data
          let red = 0,
            blue = 0,
            neutral = 0
          for (let i = 0; i < rgba.length; i += 4) {
            const [r, g, b, a] = rgba.subarray(i, i + 4)
            if (a < 200) continue
            if (r > 1.35 * b && r > 1.32 * g) red++
            if (b > 1.4 * r && b > 1.3 * g) blue++
            if (r > 80 && Math.abs(r - b) < 42 && Math.abs(r - g) < 28) neutral++
          }
          return { red, blue, neutral, rgba: [...rgba] }
        }, data.toString('base64'))
      }
      function assertSimilar(a, b) {
        const diff = a.rgba.reduce((sum, value, i) => sum + Math.abs(value - b.rgba[i]), 0) / a.rgba.length
        assert.ok(diff < 1.6, '像素平均差 ' + diff)
      }
      await page.goto(server.resolvedUrls.local[0])
      await available()
      await importFile(Buffer.from(JSON.stringify(fixture)))
      await open()
      await control('图片分辨率').selectOption('1024')
      await press('新建材质')
      const rename = control('材质名称')
      await rename.fill('棋盘面')
      await rename.press('Enter')
      const add = async (type) => {
        await control('新节点类型').selectOption(type)
        await press('添加节点')
      }
      await control('颜色 1 · 节点颜色').fill('#fa1c16')
      await add('color')
      await control('颜色 4 · 节点颜色').fill('#1244fc')
      await add('mix')
      await add('checker')
      await control('颜色混合 5 · 颜色 A').selectOption('1')
      await control('颜色混合 5 · 颜色 B').selectOption('4')
      await control('颜色混合 5 · 混合系数').selectOption('6')
      await control('输出 · 基础颜色').selectOption('5')
      await press('场景')
      await press('选取表面')
      const surface = studio.locator('.photo-surface')
      const view = await surface.boundingBox()
      await page.mouse.click(view.x + view.width * 0.49, view.y + view.height * 0.48)
      await press('应用到选中面')
      await studio.getByRole('button', { name: '面 1 · 棋盘面' }).waitFor()
      await press('退出选面')

      const patterned = await pixels(await download('导出 PNG'))
      assert.ok(
        patterned.red > 65 && patterned.blue > 65 && patterned.neutral > 500,
        '需要同时看见棋盘双色和未分配的中性表面，实际 ' +
          JSON.stringify([patterned.red, patterned.blue, patterned.neutral]),
      )
      const live = await pixels(await studio.locator('.photo-frame').screenshot())
      assert.ok(live.red > 65 && live.blue > 65, '实时预览必须使用节点输出')
      await press('材质节点')
      await control('颜色 4 · 节点颜色').fill('#23fa21')
      const green = await pixels(await download('导出 PNG'))
      assert.ok(green.blue < patterned.blue / 4, '改节点后渲染必须立即更新')
      await control('颜色 4 · 节点颜色').fill('#1244fc')
      await press('场景')
      await control('主光角度').press('End')
      await control('主光强度').press('ArrowLeft')
      await control('补光强度').press('ArrowRight')
      await control('曝光').press('ArrowLeft')
      await press('深空蓝')
      await press('16∶9')
      await studio.getByTitle('放大预览').click()
      const box = await surface.boundingBox()
      const x = box.x + box.width * 0.43,
        y = box.y + box.height * 0.51
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.mouse.move(x + 48, y - 20, { steps: 5 })
      await page.mouse.up()
      await page.keyboard.down('Shift')
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.mouse.move(x + 30, y + 21, { steps: 5 })
      await page.mouse.up()
      await page.keyboard.up('Shift')

      await press('保存场景')
      await studio.getByRole('status').filter({ hasText: '场景已写入当前工程' }).waitFor()
      await page.waitForFunction(
        () => JSON.parse(localStorage.getItem('solid.v2')).appearance?.faces.length === 1,
      )
      const saved = (await state()).appearance
      assert.equal(saved.ratio, 2)
      assert.equal(saved.size, 1024)
      assert.equal(saved.photo.light, 180)
      assert.equal(saved.photo.keyPower, 99)
      assert.equal(saved.photo.fillPower, 101)
      assert.equal(saved.photo.background, 1)
      assert.equal(saved.camera.zoom, 1.25)
      assert.ok(Math.abs(saved.camera.angle[0] - 0.53) > 0.2)
      assert.equal(saved.materials[0].output.color, 5)
      const original = await download('导出 PNG')
      assert.equal(original.readUInt32BE(16), 1024)
      assert.equal(original.readUInt32BE(20), 576)
      const originalPixels = await pixels(original)

      await press('重置外观')
      await studio.getByTitle('恢复建模视角').click()
      await press('恢复已保存场景')
      assert.equal(await control('主光角度').inputValue(), '180')
      assertSimilar(originalPixels, await pixels(await download('导出 PNG')))
      await close()
      await press('导出', page)
      const json = await download('工程文件 JSON', page)
      assert.deepEqual(JSON.parse(json).appearance, saved)
      await page.reload()
      await available()
      await open()
      assert.equal(await control('主光角度').inputValue(), '180')
      assert.equal(await control('图片分辨率').inputValue(), '1024')
      assertSimilar(originalPixels, await pixels(await download('导出 PNG')))
      await close()
      await importFile(json)
      await open()
      assertSimilar(originalPixels, await pixels(await download('导出 PNG')))
      assert.deepEqual(errors, [])
      console.log(driver, 'Chrome ' + browser.version(), '逐面节点、实时预览、灯光和相机构图恢复、PNG 与 JSON 通过')
    } finally {
      await browser.close()
    }
  }
} finally {
  await server.close()
}
