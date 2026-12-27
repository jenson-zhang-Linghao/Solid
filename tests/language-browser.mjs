import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { preview } from 'vite'
import { assertEnglish } from './language-assertions.mjs'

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
      const workspace = page.locator('body')
      const dialog = () => page.getByRole('dialog').filter({ visible: true }).last()
      const openExample = async (name) => {
        await click('File')
        await click(name)
        await click('OK')
        await ready()
      }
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
      await assertEnglish(workspace, 'starter model')

      await openExample('Dimension-driven mounting plate example')
      await page.getByTitle('Standard views', { exact: true }).click()
      await assertEnglish(page.locator('.pop.view'), 'standard viewport views')
      await click('Top view', page.locator('.pop.view'))
      const show = page.getByTitle('Show or hide', { exact: true })
      await show.click()
      await assertEnglish(page.locator('.pop.eye'), 'viewport visibility menu')
      await show.click()
      const viewport = await page.locator('.viewport').boundingBox()
      const centerX = viewport.x + viewport.width / 2
      const centerY = viewport.y + viewport.height * 0.474
      const scale = Math.min(viewport.width * 0.675 / 80, viewport.height * 0.7 / 40)
      const edgeY = centerY - 19.8 * scale
      const selection = page.locator('.context.selection')
      await page.mouse.click(centerX, centerY)
      await selection.getByText(/^Top face · [\d,.]+ mm²$/).waitFor()
      await assertEnglish(selection, 'selected face and viewport actions')
      await language('Interface language').selectOption('zh-CN')
      await selection.getByText(/^上表面 · [\d,.]+ mm²$/).waitFor()
      await language('界面语言').selectOption('en')
      await selection.getByText(/^Top face · [\d,.]+ mm²$/).waitFor()
      await click('Chamfer')
      await page.locator('.toast').getByText(
        'Select a supported straight edge, hole edge or circular edge. Shift-click to select multiple edges.',
        { exact: true },
      ).waitFor()
      await page.keyboard.down('Shift')
      await page.mouse.click(centerX, edgeY)
      await page.keyboard.up('Shift')
      await selection.getByText('2 items selected', { exact: true }).waitFor()
      await page.getByTitle('Select Edge only', { exact: true }).click()
      await page.mouse.click(centerX, edgeY)
      await selection.getByText('Edge · 80 mm', { exact: true }).waitFor()
      await page.keyboard.down('Shift')
      await page.mouse.click(centerX, centerY + 19.8 * scale)
      await page.keyboard.up('Shift')
      await selection.getByText('2 edges · 160 mm', { exact: true }).waitFor()
      await page.getByTitle('Clear selection', { exact: true }).click()
      await click('Chamfer')
      await page.locator('.toast').getByText(
        'Click an outer edge, then choose Chamfer. Shift-click to select multiple edges.',
        { exact: true },
      ).waitFor()

      await page.getByPlaceholder('Search commands').fill('hole wizard')
      await page.getByRole('button', { name: 'Hole wizard', exact: true }).first().waitFor()
      await page.keyboard.press('Escape')
      await click('File')
      await assertEnglish(workspace, 'File menu')
      await click('New part')
      await click('OK')
      await ready()
      await page.locator('.blank button').click()
      const sketch = page.locator('.sk-editor')
      await sketch.getByRole('option', { name: 'Top plane', exact: true }).waitFor({ state: 'attached' })
      await assertEnglish(sketch, 'sketch workspace')
      await page.goto(site.href)
      await ready()

      await openExample('Surfaces, sheet metal and weldments example')
      await page.locator('.tree').getByText('Return flange', { exact: true }).waitFor()
      await assertEnglish(workspace, 'manufacturing example')
      await click('Export')
      await click('Flat pattern DXF')
      await dialog().getByText(/Return flange ·/).waitFor()
      await assertEnglish(dialog(), 'flat pattern')
      await page.goto(site.href)
      await ready()

      await openExample('Recessed-hole enclosure example')
      await click('View')
      await click('Render studio')
      await dialog().getByText('Silver aluminum', { exact: true }).waitFor()
      await assertEnglish(dialog(), 'render studio')
      await click('Material nodes', dialog())
      await assertEnglish(dialog(), 'render material nodes')
      await page.goto(site.href)
      await ready()
      await click('View')
      await click('Mesh workspace')
      await click('Modifiers', dialog())
      await click('Add mirror', dialog())
      await dialog().getByLabel('Mirror axis 1', { exact: true }).waitFor()
      await assertEnglish(dialog(), 'mesh modifiers')
      await click('Geometry nodes', dialog())
      await click('Add node', dialog())
      await dialog().getByRole('option', { name: 'Linear repeat', exact: true }).waitFor({ state: 'attached' })
      await assertEnglish(dialog(), 'mesh geometry nodes')
      await page.goto(site.href)
      await ready()

      await page.locator('.tree').getByText('Four corner counterbore bosses', { exact: true }).dblclick()
      const editor = page.locator('.editor')
      const diameter = () => editor.getByRole('spinbutton', { name: 'Recess diameter', exact: true })
      await diameter().fill('1')
      await editor.locator('.error').getByText(/The counterbore diameter must be greater than the hole diameter and smaller than the boss outside diameter/).waitFor()
      await assertEnglish(workspace, 'invalid hole dimensions')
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
      await assertEnglish(step, 'STEP verification')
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
      const frontView = app.getByRole('option', { name: 'Front', exact: true })
      assert.equal(await frontView.getAttribute('value'), '前视')
      await assertEnglish(app, 'assembly workspace')
      await shot('assembly-workspace-en')
      await click('Add mate', app)
      await dialog().getByRole('button', { name: 'Pick A in viewport', exact: true }).waitFor()
      await assertEnglish(dialog(), 'mate references')
      await click('Cancel', dialog())
      await click('Assembly drawings', app)
      const drawing = app.getByRole('dialog', { name: 'Assembly drawings' })
      await click('Add sheet', drawing)
      await drawing.getByRole('img', { name: 'Drawing preview' }).getByText('Front view', { exact: true }).waitFor()
      await assertEnglish(drawing, 'assembly drawing')
      await shot('engineering-drawing-en')
      const pdf = await download('Export all sheets as PDF', drawing)
      assert.match(pdf, /^%PDF-/)
      assert(pdf.includes(Buffer.from('Front view').toString('hex')), 'The exported PDF uses English view labels')
      assert.deepEqual(errors, [])
      console.log(`${backend}: English UI, dimension errors, preferences, STEP and PDF passed`)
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
