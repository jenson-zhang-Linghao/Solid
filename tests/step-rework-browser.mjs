import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { preview } from 'vite'

const source = await readFile(new URL('../examples/step-rework-source.step', import.meta.url))
const server = await preview({ preview: { host: '127.0.0.1', port: 0 } })
const browser = await chromium.launch({ channel: 'chrome' })
const page = await browser.newPage({ viewport: { width: 1460, height: 940 } })
page.setDefaultTimeout(28000)
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
await page.addInitScript(() => {
  const post = Worker.prototype.postMessage
  Worker.prototype.postMessage = function (data, ...rest) {
    // Inject a small bad operation result that could pass a whole-body volume check.
    if (window.testBadCut && data?.importedCuts?.[3]) {
      data = {
        ...data,
        importedCuts: {
          ...data.importedCuts,
          3: { ...data.importedCuts[3], removed: data.importedCuts[3].removed + 50 },
        },
      }
    }
    return post.call(this, data, ...rest)
  }
})
const click = (title, root = page) => root.getByRole('button', { name: title, exact: true }).first().click()
const ready = () => page.locator('footer').filter({ hasText: '就绪' }).waitFor()
const state = () => page.evaluate(() => JSON.parse(localStorage.getItem('solid.v2')))
const upload = (name, bytes) =>
  page.locator('main > input[type=file]').setInputFiles({
    name,
    mimeType: name.endsWith('.step') ? 'model/step' : 'application/json',
    buffer: bytes,
  })
const dialog = page.locator('.step-dialog')
const report = async () => {
  await dialog.locator('.step-data, .error').first().waitFor()
  assert.equal(await dialog.locator('.error').count(), 0, await dialog.innerText())
  return Promise.all(
    [0, 2].map(
      async (i) =>
        +(await dialog.locator('.step-data b').nth(i).innerText()).replaceAll(',', '').split(' ')[0],
    ),
  )
}
async function exportStep() {
  await click('导出')
  await click('STEP 实体')
}
try {
  await page.goto(server.resolvedUrls.local[0])
  await ready()
  await upload('FreeCAD斜面双实体.step', source)
  const [stockSolids, stockVolume] = await report()
  assert.equal(stockSolids, 2)
  assert.equal(stockVolume, 33024)
  await click('导入为零件', dialog)
  await ready()
  await page.waitForFunction(
    () => JSON.parse(localStorage.getItem('solid.v2')).features[0]?.kind === 'stepBase',
  )
  const part = await state()
  const wedge = part.features.find((f) => f.imported.volume > 20000)
  const block = part.features.find((f) => f.id !== wedge.id)
  assert.equal(block.imported.volume, 4224)
  const support = { owner: wedge.id, sign: 1, surface: 'n-3714,9285,0', frameAxis: 0 }
  const u = (x) => (x + 0.4 * (6 + 0.4 * (x - 42))) / Math.sqrt(1.16)
  const x = u(73)
  part.name = '斜面精确再加工验收'
  part.bodyOptions = { [block.id]: { name: '保留基体' }, [wedge.id]: { name: '斜面加工体' } }
  part.features.push(
    {
      id: 3,
      kind: 'drill',
      name: '斜面盲孔',
      face: support,
      targetBody: wedge.id,
      p: { plane: 1, x: u(54), y: 34, form: 1, diameter: 6, head: 9, depth: 2, h: 4 },
    },
    {
      id: 4,
      kind: 'sketch',
      name: '斜面口袋轮廓',
      face: support,
      targetBody: wedge.id,
      p: { plane: 1, offset: 0 },
      sketch: {
        next: 9,
        points: { 1: [x - 3, 31.5], 2: [x + 3, 31.5], 3: [x + 3, 36.5], 4: [x - 3, 36.5] },
        curves: [
          [1, 2],
          [2, 3],
          [3, 4],
          [4, 1],
        ].map(([a, b], i) => ({ id: 5 + i, type: 'line', a, b })),
        rules: [],
      },
    },
    {
      id: 5,
      kind: 'profileCut',
      name: '斜面口袋',
      targetBody: wedge.id,
      baseId: wedge.id,
      sketchId: 4,
      p: { h: 3 },
      reverse: true,
    },
    {
      id: 6,
      kind: 'drill',
      name: '侧面盲孔',
      face: { owner: wedge.id, sign: 1 },
      targetBody: wedge.id,
      p: { plane: 0, x: 69, y: -1, form: 1, diameter: 4, head: 7, depth: 2, h: 6 },
    },
  )
  await upload('rework.json', Buffer.from(JSON.stringify(part)))
  const tree = page.locator('.tree')
  await tree.getByText(part.name, { exact: true }).waitFor()
  await ready()
  await tree.getByText('斜面盲孔', { exact: true }).dblclick()
  const editor = page.locator('.editor')
  await editor.locator('label').filter({ hasText: '孔深' }).locator('input[type=number]').fill('5')
  await editor.getByRole('button', { name: '确定', exact: true }).click()
  await ready()
  await page.waitForFunction(
    () => JSON.parse(localStorage.getItem('solid.v2')).features.find((f) => f.id === 3)?.p.h === 5,
  )
  await page.reload()
  await ready()

  await page.evaluate(() => {
    window.testBadCut = true
  })
  await exportStep()
  const fail = dialog.locator('.error')
  await fail.waitFor()
  assert.match(await fail.innerText(), /斜面盲孔.*斜面加工体.*精确切除量与预览差异/)
  await click('关闭', dialog)
  await page.evaluate(() => {
    window.testBadCut = false
  })
  await exportStep()
  const [count, volume] = await report()
  assert.equal(count, 2)
  assert.ok(Math.abs(volume - (stockVolume - Math.PI * 9 * 5 - 90 - Math.PI * 4 * 6)) < 0.003, String(volume))
  await dialog.getByText('导入实体切除校验（3）', { exact: true }).click()
  const diagnostics = await dialog.getByRole('list', { name: '精确切除量' }).getByRole('listitem').allTextContents()
  for (const [i, [name, expected]] of [['斜面盲孔', '141.3717'], ['斜面口袋', '90'], ['侧面盲孔', '75.3982']].entries()) {
    assert.equal(diagnostics[i], name + ' · 斜面加工体 · ' + expected + ' mm³')
  }
  const [download] = await Promise.all([page.waitForEvent('download'), click('下载 STEP', dialog)])
  const bytes = await readFile(await download.path())
  assert.match(bytes.toString(), /CYLINDRICAL_SURFACE/)
  if (process.env.SOLID_REWORK_DIR) {
    await mkdir(process.env.SOLID_REWORK_DIR, { recursive: true })
    await writeFile(join(process.env.SOLID_REWORK_DIR, 'step-rework-result.step'), bytes)
  }
  await click('关闭', dialog)
  if (process.env.SOLID_WORKFLOW_EVIDENCE) {
    await click('文件')
    const [project] = await Promise.all([page.waitForEvent('download'), click('下载工程文件')])
    await project.saveAs(join(process.env.SOLID_REWORK_DIR, 'step-rework.solid.json'))
  }
  await upload('reworked.step', bytes)
  assert.deepEqual(await report(), [count, volume])
  await click('导入为零件', dialog)
  await ready()
  assert.equal(
    (await state()).features.map((f) => f.imported.volume).sort((a, b) => a - b)[0],
    block.imported.volume,
  )
  assert.deepEqual(errors, [])
  console.log('导入实体跨斜面及侧面连续加工、三次切除量、重开和双实体回读通过')
} finally {
  await browser.close()
  await server.close()
}
