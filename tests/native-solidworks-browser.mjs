import { chromium } from 'playwright-core'
import { preview } from 'vite'
import { readFile, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import assert from 'node:assert/strict'
import { createNativeSolidWorks } from '../server/native-solidworks.mjs'
import { examplePdf, fixture, originalStep } from './native-solidworks-fixture.mjs'

const bridge = createNativeSolidWorks({
  convert: async (input, output) => {
    const name = basename(input)
    if (name === '装配.SLDASM')
      assert.equal(await readFile(join(dirname(input), '轴销.sldprt'), 'utf8'), 'placeholder')
    await writeFile(output, JSON.stringify(fixture(name)))
  },
})
const server = await preview({
  configFile: false,
  preview: { host: '127.0.0.1', port: 0, open: false },
  plugins: [
    {
      name: 'test-native-bridge',
      configurePreviewServer(store) {
        store.middlewares.use(bridge.handle)
      },
    },
  ],
})
const browser = await chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(17000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const dialog = page.getByRole('dialog', { name: '导入 SolidWorks', exact: true })
  const main = page.locator('main')
  const click = (name, root = dialog) => root.getByRole('button', { name, exact: true }).first().click()
  const ready = () => page.locator('footer').filter({ hasText: '就绪' }).waitFor()
  const file = (name, buffer) => ({ name, mimeType: 'application/octet-stream', buffer })
  const placeholder = Buffer.from('placeholder')
  const initialSource = page.locator('main > input[type=file]')
  async function open() {
    await click('文件', page)
    await click('导入 SolidWorks…', page)
    await dialog.waitFor()
  }
  async function handleDownload(action) {
    const [event] = await Promise.all([page.waitForEvent('download'), action()])
    return { bytes: await readFile(await event.path()), name: event.suggestedFilename() }
  }
  await page.goto(server.resolvedUrls.local[0])
  await ready()
  await open()
  await dialog
    .getByLabel('SolidWorks 主文件', { exact: true })
    .setInputFiles(file('零件.SLDPRT', placeholder))
  await click('导入原生文件')
  await dialog.getByText('包围盒（长 × 宽 × 高）', { exact: false }).waitFor()
  const source = await handleDownload(() => click('下载精确 STEP'))
  assert.ok(source.bytes.equals(originalStep))
  await click('导入为零件')
  await dialog.waitFor({ state: 'hidden' })
  await ready()
  await main.locator('.tree').getByText('零件', { exact: true }).waitFor()
  await click('导出', page)
  const persisted = await handleDownload(() => click('工程文件 JSON', page))
  const saved = JSON.parse(persisted.bytes)
  assert.deepEqual(saved.nativeSource, { file: '零件.SLDPRT', configuration: '默认', version: 'fixture' })
  assert.equal(saved.features[0].kind, 'stepBase')
  console.log('桥接接线夹具 · SLDPRT 精确 STEP、零件创建及来源保存通过')

  await open()
  await dialog
    .getByLabel('SolidWorks 主文件', { exact: true })
    .setInputFiles(file('装配.SLDASM', placeholder))
  await dialog.getByLabel('SolidWorks 依赖', { exact: true }).setInputFiles(file('轴销.sldprt', placeholder))
  await click('导入原生文件')
  await dialog.getByRole('navigation', { name: 'SolidWorks 装配层级' }).waitFor()
  await dialog.getByText('包围盒（长 × 宽 × 高）', { exact: false }).waitFor()
  assert.equal(await dialog.getByRole('button', { name: '导入为零件' }).count(), 0)
  await click('展开 连接座-1')
  await click('轴销-2')
  await dialog.getByText('135 / -6 / 22 mm', { exact: true }).waitFor()
  await dialog.getByText('缺失引用', { exact: true }).waitFor()
  const pkg = await handleDownload(() => click('保存交换包'))
  assert.deepEqual(JSON.parse(pkg.bytes), fixture('装配.SLDASM'))
  await click('关闭')
  await dialog.waitFor({ state: 'hidden' })
  await initialSource.setInputFiles(file(pkg.name, pkg.bytes))
  await dialog.getByRole('navigation', { name: 'SolidWorks 装配层级' }).waitFor()
  await click('展开 连接座-1')
  await dialog.getByText('定位板-1', { exact: true }).waitFor()
  console.log('桥接接线夹具 · SLDASM STEP 预览、子装配层级、根装配位姿、缺失引用及重开通过')

  await click('另选文件')
  await dialog
    .getByLabel('SolidWorks 主文件', { exact: true })
    .setInputFiles(file('图纸.SLDDRW', placeholder))
  await click('导入原生文件')
  await dialog.getByText('297 × 210 mm', { exact: true }).waitFor()
  await dialog.getByText('主视图', { exact: true }).waitFor()
  await click('详图')
  await dialog.getByText('420 × 297 mm', { exact: true }).waitFor()
  await dialog.getByText('剖视 A-A', { exact: true }).waitFor()
  await dialog.getByText('尺寸文字（1）', { exact: true }).click()
  await dialog.getByText(/Ø 22 \+0\.20 -0\.10/).waitFor()
  const frame = dialog.locator('iframe[title="SolidWorks 工程图 PDF"]')
  assert.match(await frame.getAttribute('src'), /#page=2$/)
  const drawing = await handleDownload(() => click('下载工程图 PDF'))
  assert.ok(drawing.bytes.equals(examplePdf()))
  const savedDrawing = await handleDownload(() => click('保存交换包'))
  assert.deepEqual(JSON.parse(savedDrawing.bytes).sheets, fixture('图纸.SLDDRW').sheets)
  await click('另选文件')
  await dialog
    .getByLabel('SolidWorks 交换包', { exact: true })
    .setInputFiles(file('破损.solidworks.json', Buffer.from('{}')))
  await dialog.getByRole('alert').getByText('请选择有效的 SolidWorks 交换包').waitFor()
  await click('关闭')
  await page.route('**/api/native-solidworks', (route) => route.fulfill({ json: { available: false } }))
  await open()
  await dialog.getByText(/本机桌面桥接器未启用/).waitFor()
  assert.ok(await dialog.getByRole('button', { name: '导入原生文件' }).isDisabled())
  await dialog
    .getByLabel('SolidWorks 交换包', { exact: true })
    .setInputFiles(file(savedDrawing.name, savedDrawing.bytes))
  await dialog.getByText('主视图', { exact: true }).waitFor()
  assert.deepEqual(errors, [])
  console.log('桥接接线夹具 · SLDDRW 多图纸、比例、视图、PDF 逐字节保存及损坏包诊断通过')
} finally {
  await browser.close()
  await server.close()
}
