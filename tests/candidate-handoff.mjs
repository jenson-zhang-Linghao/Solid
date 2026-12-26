import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { preview } from 'vite'
import pkg from '../package.json' with { type: 'json' }

const [evidence = `artifacts/release-candidates/${pkg.version}/evidence`, remote] = process.argv.slice(2)
const projects = {
  machining: join(evidence, 'machining', 'step-rework.solid.json'),
  assembly: join(evidence, 'nested-assembly', 'nested-assembly.solid-assembly.json'),
  sheet: join(evidence, 'sheet', 'sheet-cut.solid.json'),
}
const server = remote ? undefined : await preview({ preview: { host: '127.0.0.1', port: 0 } })
const url = new URL(remote ?? server.resolvedUrls.local[0])
const rows = []
let browser, buildIndexSha256, chrome

const button = (root, name) => root.getByRole('button', { name, exact: true }).first()
const click = (root, name) => button(root, name).click()
const ready = (page) => page.locator('footer').filter({ hasText: '就绪' }).waitFor()
async function download(page, root, name) {
  const [file] = await Promise.all([page.waitForEvent('download'), click(root, name)])
  return readFile(await file.path())
}

try {
  const html = await fetch(url)
  assert.equal(html.status, 200)
  buildIndexSha256 = createHash('sha256')
    .update(Buffer.from(await html.arrayBuffer()))
    .digest('hex')
  browser = await chromium.launch({ channel: 'chrome' })
  chrome = browser.version()
  for (const backend of ['WebGPU', 'WebGL 2']) {
    for (const [kind, project] of Object.entries(projects)) {
      const source = await readFile(project)
      const sourceDocument = JSON.parse(source)
      const context = await browser.newContext({
        viewport: { width: 1480, height: 980 },
      })
      const page = await context.newPage()
      const errors = []
      page.on('pageerror', (error) => errors.push(error.message))
      page.setDefaultTimeout(45000)
      if (backend === 'WebGL 2')
        await page.addInitScript(() => Object.defineProperty(navigator, 'gpu', { value: undefined }))
      try {
        await page.goto(new URL(kind === 'assembly' ? '#assembly' : '/', url).href)
        const label = kind === 'assembly' ? '.assembly-backend' : 'footer .backend'
        await page.locator(label).getByText(backend, { exact: true }).waitFor()
        let result
        if (kind === 'assembly') {
          const app = page.locator('.assembly-app')
          await app.getByLabel('打开装配文件', { exact: true }).setInputFiles(project)
          await page.waitForFunction(
            (name) => document.querySelector('[aria-label="装配名称"]')?.value === name,
            sourceDocument.name,
          )
          const restored = JSON.parse(await download(page, app, '导出装配'))
          assert.deepEqual(restored.groups, sourceDocument.groups)
          assert.deepEqual(restored.instances, sourceDocument.instances)
          assert.deepEqual(restored.mates, sourceDocument.mates)
          assert.deepEqual(restored.pages, sourceDocument.pages)
          await click(app, '装配工程图')
          const drawing = app.getByRole('dialog', {
            name: '装配工程图',
            exact: true,
          })
          const pdf = await download(page, drawing, '导出整套 PDF')
          assert.match(pdf.toString('latin1'), /\/Type \/Pages \/Count 3\b/)
          result = { pages: 3, instances: restored.instances.length }
        } else {
          await page.locator('main > input[type=file]').setInputFiles(project)
          await page.locator('.tree').getByText(sourceDocument.name, { exact: true }).waitFor()
          await ready(page)
          await click(page, '文件')
          const restored = JSON.parse(await download(page, page, '下载工程文件'))
          assert.deepEqual(restored.features, sourceDocument.features)
          await click(page, '导出')
          if (kind === 'machining') {
            await click(page, 'STEP 实体')
            const dialog = page.locator('.step-dialog')
            await dialog.locator('.step-data, .error').first().waitFor()
            assert.equal(await dialog.locator('.error').count(), 0, await dialog.innerText())
            const solids = +(await dialog.locator('.step-data b').first().innerText())
            assert.equal(solids, 2)
            assert.match((await download(page, dialog, '下载 STEP')).toString(), /CYLINDRICAL_SURFACE/)
            result = { solids }
          } else {
            await click(page, '钣金展开 DXF')
            const sheet = page.getByRole('dialog', {
              name: '展开钣金',
              exact: true,
            })
            const dxf = (await download(page, sheet, '下载展开 DXF')).toString()
            assert.match(dxf, /\r\nBEND_UP\r\n100\r\nAcDbLine/)
            assert.match(dxf, /\r\nBEND_DOWN\r\n100\r\nAcDbLine/)
            result = { bendLayers: ['BEND_UP', 'BEND_DOWN'] }
          }
        }
        assert.deepEqual(errors, [])
        rows.push({
          backend,
          kind,
          projectSha256: createHash('sha256').update(source).digest('hex'),
          ...result,
        })
        console.log(backend, kind, '从导出工程重开和重新交付通过')
      } finally {
        await context.close()
      }
    }
  }
} finally {
  await browser?.close()
  if (server) await server.close()
}
const report = {
  version: pkg.version,
  status: 'passed',
  buildIndexSha256,
  chrome,
  rows,
}
await writeFile(join(evidence, 'candidate-handoff.json'), JSON.stringify(report, null, 2) + '\n')
