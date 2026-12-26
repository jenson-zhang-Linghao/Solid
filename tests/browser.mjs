import { chromium } from 'playwright-core'
import { preview } from 'vite'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const server = await preview({ preview: { host: '127.0.0.1', port: 0, open: false } })
const url = server.resolvedUrls.local[0]
try {
  for (const fallback of [false, true]) {
    const browser = await chromium.launch({
      channel: 'chrome',
      args: fallback ? ['--enable-unsafe-swiftshader'] : [],
    })
    const page = await browser.newPage({ viewport: { width: 1366, height: 830 } })
    const errors = []
    page.on('pageerror', (err) => errors.push(err.message))
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text().slice(0, 300))
    })
    if (fallback)
      await page.addInitScript(() => Object.defineProperty(navigator, 'gpu', { value: undefined }))
    page.setDefaultTimeout(7000)
    const t = (label) => page.getByText(label, { exact: true }).first()
    const click = (label) => t(label).click()
    const action = (label) => page.locator('.context').getByTitle(label).click()
    const tool = (label) => page.locator('.ribbon').getByText(label, { exact: true }).click()
    const value = async (label, val) =>
      page.locator('label').filter({ hasText: label }).locator('input').fill(String(val))
    const get = () => page.evaluate(() => JSON.parse(localStorage.getItem('solid.v2')))
    const saved = () => page.getByTitle('已保存到本机', { exact: true }).waitFor()
    async function saveFile(name) {
      await click('导出')
      const [file] = await Promise.all([page.waitForEvent('download'), click(name)])
      return readFile(await file.path())
    }
    try {
      await page.goto(url)
      await page.getByText(fallback ? 'WebGL 2' : 'WebGPU', { exact: true }).waitFor()
      assert.ok(await page.locator('.brand img').evaluate((el) => el.naturalWidth > 0))
      await click('文件')
      await click('新建零件')
      await click('确定')
      await tool('基准面')
      await click('确定')
      await click('基准面1')
      await tool('拉伸凸台')
      await value('宽度', 80)
      await value('深度', 40)
      await value('高度', 10)
      await click('确定')
      await click('基准面1')
      await action('编辑特征')
      await value('偏移距离', 35)
      await click('确定')
      await saved()
      assert.equal((await get()).features[1].planeId, 1)
      await tool('拉伸切除')
      await value('水平位置', -20)
      await value('半径', 4)
      await click('确定')
      await tool('基准面')
      await click('确定')
      await click('切除-拉伸1')
      await tool('线性阵列')
      assert.equal(
        await page.locator('label').filter({ hasText: '源特征' }).locator('select').inputValue(),
        '3',
      )
      await value('实例数', 2)
      await value('间距', 40)
      await click('确定')
      await click('切除-拉伸1')
      await action('压缩特征')
      await t('联动停用').waitFor()
      await click('评估')
      await tool('质量属性')
      assert.match(await page.locator('.dialog').innerText(), /32,000 mm³/)
      await page.keyboard.press('Escape')
      await click('切除-拉伸1')
      await action('解除压缩')
      await tool('质量属性')
      assert.match(await page.locator('.dialog').innerText(), /30,995.09 mm³/)
      await page.keyboard.press('Escape')
      await click('切除-拉伸1')
      await action('删除特征')
      assert.match(await page.locator('.cascade').innerText(), /线性阵列1/)
      await click('取消')
      assert.equal((await get()).features.length, 5)
      await action('删除特征')
      await click('确定')
      await saved()
      assert.equal((await get()).features.length, 3)
      await page.keyboard.press('Control+z')
      await saved()
      assert.equal((await get()).features.length, 5)
      await page.reload()
      await t('线性阵列1').waitFor()
      await t(fallback ? 'WebGL 2' : 'WebGPU').waitFor()
      const stl = await saveFile('STL 模型')
      assert.ok(stl.length > 1000 && stl.length === 84 + 50 * stl.readUInt32LE(80))
      const json = await saveFile('工程文件 JSON')
      const data = JSON.parse(json)
      assert.equal(data.features[4].sourceId, 3)
      await click('文件')
      await click('新建零件')
      await click('确定')
      const upload = (buffer) =>
        page
          .locator('input[type=file]')
          .setInputFiles({ name: 'test.json', mimeType: 'application/json', buffer })
      await upload(json)
      await t('线性阵列1').waitFor()
      await saved()
      await upload(Buffer.from('{"schemaVersion":99,"features":[]}'))
      await page.locator('.toast').filter({ hasText: '无法打开' }).waitFor()
      assert.deepEqual(await get(), data)
      await click('文件')
      await click('恢复上次保存')
      await t('创建第一个特征').waitFor()
      await page.keyboard.press('Control+z')
      await t('线性阵列1').waitFor()
      await click('文件')
      await click('双孔安装板示例')
      await click('确定')
      await click('安装孔')
      await page.locator('.links').getByText('孔阵列', { exact: true }).waitFor()
      if (!fallback && process.env.SOLID_SCREENSHOT) {
        await page.waitForTimeout(400)
        await page.screenshot({ path: process.env.SOLID_SCREENSHOT })
      }
      await action('压缩特征')
      await t('联动停用').waitFor()
      await saved()
      await page.evaluate(() => localStorage.setItem('solid.v2', 'broken'))
      await page.reload()
      await t('已暂停自动覆盖 · 手动保存').waitFor()
      await t('孔阵列').waitFor()
      assert.equal(await page.evaluate(() => localStorage.getItem('solid.v2')), 'broken')
      await click('已暂停自动覆盖 · 手动保存')
      await saved()
      assert.equal((await get()).name, '双孔安装板')
      const legacy = {
        name: '旧工程',
        material: 0,
        features: [
          { id: 1, kind: 'box', name: '测试板', p: { plane: 1, w: 10, d: 8, h: 10, x: 0, y: 0, offset: 0 } },
          { id: 3, kind: 'linear', name: '旧阵列', p: { axis: 0, step: 20, count: 2 } },
        ],
      }
      await upload(Buffer.from(JSON.stringify(legacy)))
      await t('待修复').waitFor()
      await click('旧阵列')
      await action('编辑特征')
      await page.locator('label').filter({ hasText: '源特征' }).locator('select').selectOption('1')
      await click('确定')
      await t('实体 (2)').waitFor()
      await saved()
      assert.equal((await get()).features[1].sourceId, 1)
      assert.deepEqual(errors, [])
      console.log(fallback ? 'WebGL 2' : 'WebGPU', '依赖、压缩、删除、撤销、刷新、导出、导入、恢复通过')
    } catch (err) {
      console.error(errors, await page.locator('body').innerText())
      await page.screenshot({ path: join(tmpdir(), 'solid-failure.png') })
      throw err
    } finally {
      await browser.close()
    }
  }
} finally {
  await server.close()
}
