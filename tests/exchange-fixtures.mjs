import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import { preview } from 'vite'

export const files = ['analytic.step', 'faceted.step', 'flat-bends.dxf', 'flat-cut.dxf']
export const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
const document = (name, features) => ({ schemaVersion: 2, unit: 'mm', name, material: 0, features })
const analytic = document('独立回读 · 双实体锥孔板', [
  { id: 1, kind: 'box', name: '左侧孔板', p: { plane: 1, x: -25, y: 13, w: 48, d: 32, h: 14, offset: 4 } },
  {
    id: 2,
    kind: 'box',
    name: '异位校准块',
    newBody: true,
    p: { plane: 1, x: 34, y: -18, w: 26, d: 18, h: 10, offset: -7 },
  },
  {
    id: 3,
    kind: 'drill',
    name: '锥形通孔',
    face: { owner: 1, sign: 1 },
    through: true,
    p: { plane: 1, x: -29, y: 17, form: 3, diameter: 8, head: 14, depth: 3, h: 8 },
  },
  {
    id: 4,
    kind: 'drill',
    name: '侧向盲孔',
    face: { owner: 1, sign: 1 },
    p: { plane: 0, x: -13, y: 10, form: 1, diameter: 4, head: 8, depth: 2, h: 7 },
  },
])
const faceted = document('独立回读 · 横向空心扫描', [
  {
    id: 1,
    kind: 'spaceSweep',
    name: '直管面片',
    p: { diameter: 12, bend: 16, scale: 1 },
    spaceSweep: {
      wall: 2,
      path: [
        [9, 31, -8],
        [49, 31, -8],
      ],
    },
  },
])
const sheet = document('独立回读 · 双向折弯', [
  { id: 1, kind: 'sheetBase', name: '基体法兰', p: { w: 60, d: 45, thickness: 3, kFactor: 0.42 } },
  {
    id: 2,
    kind: 'sheetHole',
    name: '首段孔',
    sheetParent: 1,
    sheetFlange: 1,
    p: { x: 12, y: -8, diameter: 5 },
  },
  {
    id: 3,
    kind: 'sheetBend',
    name: '向上折弯',
    sheetParent: 2,
    p: { length: 24, bendRadius: 4, bendAngle: 60 },
  },
  {
    id: 4,
    kind: 'sheetHole',
    name: '中段孔',
    sheetParent: 3,
    sheetFlange: 3,
    p: { x: 12, y: 8, diameter: 6 },
  },
  {
    id: 5,
    kind: 'sheetBend',
    name: '向下折弯',
    sheetParent: 4,
    p: { length: 23, bendRadius: 5, bendAngle: -45 },
  },
  {
    id: 6,
    kind: 'sheetHole',
    name: '末段孔',
    sheetParent: 5,
    sheetFlange: 5,
    p: { x: 9, y: -4, diameter: 4 },
  },
])

export async function exportsTo(directory) {
  const server = await preview({ preview: { host: '127.0.0.1', port: 0 } })
  let browser
  try {
    browser = await chromium.launch({ channel: 'chrome' })
    const page = await browser.newPage({ viewport: { width: 1440, height: 940 } })
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.setDefaultTimeout(20000)
    const click = (name, root = page) => root.getByRole('button', { name, exact: true }).first().click()
    const ready = () => page.locator('footer').filter({ hasText: '就绪' }).waitFor()
    async function load(model) {
      await page.locator('main > input[type=file]').setInputFiles({
        name: 'exchange.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(model)),
      })
      await page.locator('.tree').getByText(model.name, { exact: true }).waitFor()
      await ready()
    }
    const records = {}
    async function save(filename, button, root) {
      const [download] = await Promise.all([
        page.waitForEvent('download', { timeout: 90000 }),
        click(button, root),
      ])
      const bytes = await readFile(await download.path())
      await writeFile(new URL(filename, directory), bytes)
      records[filename] = { bytes: bytes.length, sha256: digest(bytes) }
      console.log('已导出', filename)
    }
    async function step(model, name) {
      await load(model)
      await click('导出')
      await click('STEP 实体')
      const dialog = page.locator('.step-dialog')
      await dialog.locator('.step-data, .error').first().waitFor({ timeout: 90000 })
      assert.equal(await dialog.locator('.error').count(), 0, await dialog.innerText())
      await save(name, '下载 STEP', dialog)
      await click('关闭', dialog)
    }

    await page.goto(server.resolvedUrls.local[0])
    await ready()
    await step(analytic, 'analytic.step')
    await step(faceted, 'faceted.step')
    await load(sheet)
    await click('制造')
    await page.getByTitle('展开钣金', { exact: true }).first().click()
    const flat = page.getByRole('dialog', { name: '展开钣金', exact: true })
    await flat.getByRole('img', { name: '钣金展开预览' }).waitFor()
    await save('flat-bends.dxf', '下载展开 DXF', flat)
    await flat.getByLabel('包含折弯线').uncheck()
    await save('flat-cut.dxf', '下载展开 DXF', flat)
    assert.deepEqual(errors, [])
    return { browser: browser.version(), files: records }
  } finally {
    await browser?.close()
    await server.close()
  }
}
