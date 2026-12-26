import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import { preview } from 'vite'

const server = await preview({ preview: { host: '127.0.0.1', port: 0 } })
const fixture = {
  schemaVersion: 2,
  unit: 'mm',
  name: '网格验收块',
  material: 0,
  features: [{ id: 1, name: '原参数长方体', kind: 'base', p: { w: 80, d: 50, h: 22 } }],
}
try {
  for (const fallback of [false, true]) {
    const browser = await chromium.launch({
      channel: 'chrome',
      args: fallback ? ['--enable-unsafe-swiftshader'] : [],
    })
    try {
      const page = await browser.newPage({ viewport: { width: 1480, height: 900 } })
      if (fallback)
        await page.addInitScript(() => Object.defineProperty(navigator, 'gpu', { value: undefined }))
      const driver = fallback ? 'WebGL 2' : 'WebGPU'
      page.setDefaultTimeout(13000)
      const errors = []
      page.on('pageerror', (e) => errors.push(e.message))
      page.on('console', (m) => {
        if (m.type() === 'error') errors.push(m.text().slice(0, 500))
      })
      const panel = page.getByRole('dialog', { name: '网格工作区' })
      const button = (label, root = panel) => root.getByRole('button', { name: label, exact: true }).first()
      const click = (label, root = panel) => button(label, root).click()
      const field = (label) => panel.getByLabel(label, { exact: true })
      const stats = () => field('预览网格统计').innerText()
      const instances = () => field('预览实例数量').innerText()
      const available = () => page.locator('footer').filter({ hasText: '就绪' }).waitFor()
      const state = () => page.evaluate(() => JSON.parse(localStorage.getItem('solid.v2')))
      const open = async () => {
        await click('视图', page)
        await click('网格工作区', page)
        await panel.getByText(driver, { exact: true }).waitFor()
      }
      const close = async () => {
        await click('关闭')
        await panel.waitFor({ state: 'hidden' })
      }
      const load = async (buffer) => {
        await page.locator('input[type=file]').setInputFiles({
          name: 'mesh-test.json',
          mimeType: 'application/json',
          buffer,
        })
        await page.locator('.tree').getByText(fixture.name, { exact: true }).waitFor()
        await available()
        await page.getByTitle('已保存到本机').waitFor()
      }
      const file = async (label) => {
        await click('导出', page)
        const [download] = await Promise.all([page.waitForEvent('download'), click(label, page)])
        return readFile(await download.path())
      }
      await page.goto(server.resolvedUrls.local[0])
      await available()
      await load(Buffer.from(JSON.stringify(fixture)))
      const before = await file('STL 模型')
      await open()
      assert.equal(await stats(), '8 顶点 · 12 三角面')
      const canvas = panel.locator('.mesh-canvas')
      const box = await canvas.boundingBox()
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
      await panel.getByText('已选 2 个相连的共面三角面').waitFor()
      await click('挤出选中面')
      assert.match(await stats(), /20 三角面/)
      await click('撤销网格修改')
      assert.match(await stats(), /12 三角面/)
      await click('重做')
      assert.match(await stats(), /20 三角面/)
      await click('顶点')
      await field('顶点编号').fill('1')
      const x = Number(await field('顶点 X（mm）').inputValue())
      await field('顶点 X（mm）').fill(String(x + 2))
      await click('移动顶点')
      assert.equal(Number(await field('顶点 X（mm）').inputValue()), x + 2)
      const editPixels = await canvas.screenshot()

      await click('修改器')
      await click('添加细分')
      assert.match(await stats(), /80 三角面/)
      await click('添加镜像')
      assert.match(await stats(), /160 三角面/)
      await field('镜像平面位置（mm） 2').fill('0')
      await field('裁切并拼合 2').check()
      assert.equal(await panel.getByRole('alert').count(), 0)
      const beforeOrder = await canvas.screenshot()
      await click('上移镜像 2')
      assert.equal(
        await panel.getByLabel('修改器堆栈').getByRole('listitem').first().getAttribute('aria-label'),
        '镜像 2',
      )
      const afterOrder = await canvas.screenshot()
      assert.ok(!beforeOrder.equals(afterOrder), '交换修改器顺序应改变裁切后的网格')
      await field('启用细分 1').uncheck()
      const unsmoothed = await stats()
      await field('启用细分 1').check()
      assert.notEqual(await stats(), unsmoothed)
      assert.ok(!editPixels.equals(afterOrder))

      await click('几何节点')
      await click('添加节点')
      assert.equal(await instances(), '3 个实例')
      await field('新几何节点类型').selectOption('number')
      await click('添加节点')
      await field('数值 2 · 常量').fill('5')
      await panel
        .getByRole('region', { name: '线性重复 1', exact: true })
        .getByRole('combobox', { name: '线性重复 1 · 实例数' })
        .selectOption('2')
      assert.equal(await instances(), '5 个实例')
      await field('新几何节点类型').selectOption('grid')
      await click('添加节点')
      assert.equal(await instances(), '30 个实例')
      await panel
        .getByRole('region', { name: '矩形网格 3', exact: true })
        .getByRole('spinbutton', { name: '矩形网格 3 · 列数' })
        .fill('2')
      assert.equal(await instances(), '20 个实例')
      await click('保存网格工作区')
      await panel.getByText('网格副本已写入当前工程').waitFor()
      await page.waitForFunction(
        () => JSON.parse(localStorage.getItem('solid.v2')).meshCopy?.graph.output === 3,
      )
      const saved = await state()
      assert.deepEqual(saved.features, fixture.features)
      assert.deepEqual(
        saved.meshCopy.modifiers.map((m) => m.kind),
        ['mirror', 'subdivide'],
      )
      assert.equal(saved.meshCopy.mesh.vertices[0][0], x + 2)
      await close()
      const json = await file('工程文件 JSON')
      assert.deepEqual(JSON.parse(json).meshCopy, saved.meshCopy)
      assert.ok((await file('STL 模型')).equals(before), '网格工作区不应覆盖参数模型的 STL')

      await page.reload()
      await available()
      await open()
      assert.match(await stats(), /20 三角面/)
      await click('几何节点')
      assert.equal(await instances(), '20 个实例')
      await field('数值 2 · 常量').fill('4')
      assert.equal(await instances(), '16 个实例')
      await close()
      assert.equal((await state()).meshCopy.graph.nodes[1].value, 5)
      await load(json)
      await open()
      await click('几何节点')
      assert.equal(await instances(), '20 个实例')
      await page.setViewportSize({ width: 660, height: 780 })
      assert.ok(
        await panel.evaluate(
          (p) => p.scrollWidth <= p.clientWidth + 1 && p.scrollHeight <= p.clientHeight + 1,
        ),
      )
      assert.deepEqual(errors, [])
      console.log(
        driver,
        '选面挤出、移动顶点、撤销重做、修改器顺序、节点联动、重开继续编辑及原 STL 数据完整通过',
      )
    } catch (error) {
      console.error(error)
      throw error
    } finally {
      await browser.close()
    }
  }
} finally {
  await server.close()
}
