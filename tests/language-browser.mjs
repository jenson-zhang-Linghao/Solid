import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { preview } from 'vite'

const remote = process.env.SOLID_LANGUAGE_URL
const screenshots = process.env.SOLID_LANGUAGE_SHOTS
const server = remote ? undefined : await preview({
  build: { outDir: process.env.SOLID_LANGUAGE_BUILD ?? 'dist' },
  preview: { host: '127.0.0.1', port: 0 },
})
const site = new URL(remote ?? server.resolvedUrls.local[0])
site.searchParams.set('lang', 'en')
if (screenshots) await mkdir(screenshots, { recursive: true })

let browser
try {
  browser = await chromium.launch({ channel: 'chrome' })
  for (const backend of ['WebGPU', 'WebGL 2']) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, locale: 'en-US' })
    if (backend === 'WebGL 2')
      await context.addInitScript(() => Object.defineProperty(navigator, 'gpu', { value: undefined }))
    try {
      const page = await context.newPage()
      page.setDefaultTimeout(35000)
      const errors = []
      page.on('pageerror', (error) => errors.push(error.message))
      const click = (name, root = page) => root.getByRole('button', { name, exact: true }).first().click()
      const ready = () => page.locator('footer').filter({ hasText: 'Ready' }).waitFor()
      const language = (name) => page.getByRole('combobox', { name, exact: true })
      const shot = async (name) => {
        if (!screenshots || backend !== 'WebGPU') return
        await page.mouse.move(1430, 950)
        await page.screenshot({ path: join(screenshots, name + '.png'), animations: 'disabled' })
      }
      async function download(label, root) {
        const [file] = await Promise.all([page.waitForEvent('download', { timeout: 90000 }), click(label, root)])
        return readFile(await file.path(), 'latin1')
      }

      if (remote) {
        const defaultUrl = new URL(site)
        defaultUrl.searchParams.delete('lang')
        await page.goto(defaultUrl.href)
        assert.equal(await language('Interface language').inputValue(), 'en')
      }
      await page.goto(site.href)
      await page.locator('footer .backend').getByText(backend, { exact: true }).waitFor()
      await ready()
      await page.getByPlaceholder('Search commands').fill('hole wizard')
      await page.getByRole('button', { name: 'Hole wizard', exact: true }).first().waitFor()
      await page.keyboard.press('Escape')
      await click('File')
      await click('Recessed-hole enclosure example')
      await click('OK')
      await page.locator('.tree').getByText('Four corner counterbore bosses', { exact: true }).dblclick()
      const editor = page.locator('.editor')
      const diameter = () => editor.getByRole('spinbutton', { name: 'Recess diameter', exact: true })
      await diameter().fill('11.2')
      await language('Interface language').selectOption('zh-CN')
      assert.equal(await editor.getByRole('spinbutton', { name: '沉孔直径', exact: true }).inputValue(), '11.2')
      await language('界面语言').selectOption('en')
      assert.equal(await diameter().inputValue(), '11.2')
      assert.equal(await page.locator('html').getAttribute('lang'), 'en')
      if (screenshots && backend === 'WebGPU') {
        await page.mouse.move(960, 395)
        await page.mouse.down()
        await page.mouse.move(952, 450, { steps: 8 })
        await page.mouse.up()
        await page.keyboard.press('f')
      }
      await shot('part-modeling-en')
      await click('OK', editor)
      await ready()
      await page.getByTitle('Saved locally', { exact: true }).waitFor()
      await page.evaluate(() => {
        const url = new URL(location.href)
        url.searchParams.delete('lang')
        history.replaceState(null, '', url)
      })
      await page.reload()
      await ready()
      assert.equal(await language('Interface language').inputValue(), 'en')
      await click('Export')
      await click('STEP solid')
      const step = page.locator('.step-dialog')
      await step.getByText('STEP round-trip verification passed', { exact: true }).waitFor({ timeout: 90000 })
      assert.match(await download('Download STEP', step), /MANIFOLD_SOLID_BREP/)
      await click('Close', step)

      const assemblyUrl = new URL(site)
      assemblyUrl.hash = 'assembly'
      await page.goto(assemblyUrl.href)
      const app = page.locator('.assembly-app')
      await app.locator('.assembly-backend').getByText(backend, { exact: true }).waitFor()
      await click('Fixture and bushing example', app)
      await app.getByText('Saved locally', { exact: true }).waitFor()
      await app.getByRole('button', { name: 'Select instance Bushing', exact: true }).waitFor()
      assert.equal(await app.getByLabel('Assembly name', { exact: true }).inputValue(), 'Fixture, bushing and guide shaft')
      await shot('assembly-workspace-en')
      await click('Assembly drawings', app)
      const drawing = app.getByRole('dialog', { name: 'Assembly drawings' })
      await click('Add sheet', drawing)
      await drawing.getByRole('img', { name: 'Drawing preview' }).getByText('Front view', { exact: true }).waitFor()
      await shot('engineering-drawing-en')
      const pdf = await download('Export all sheets as PDF', drawing)
      assert.match(pdf, /^%PDF-/)
      assert(pdf.includes(Buffer.from('Front view').toString('hex')), 'The exported PDF uses English view labels')
      assert.deepEqual(errors, [])
      console.log(`${backend}: English command search, live language switch, saved preference, STEP and PDF passed`)
    } catch (error) {
      const page = context.pages().at(-1)
      if (page) console.error((await page.locator('body').innerText()).slice(-2800))
      throw error
    } finally {
      await context.close()
    }
  }
} finally {
  await browser?.close()
  if (server) await server.close()
}
