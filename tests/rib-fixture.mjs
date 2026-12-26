import { readFile, writeFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import { preview } from 'vite'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
export async function runRibTest(name, run) {
  const server = await preview({ preview: { host: '127.0.0.1', port: 0, open: false } })
  const browser = await chromium.launch({ channel: 'chrome' })
  const page = await browser.newPage({ viewport: { width: 1400, height: 860 } })
  page.setDefaultTimeout(8000)
  const errors = []
  let background = false
  page.on('worker', (w) => {
    if (w.url().includes('geometry.worker')) background = true
  })
  page.on('pageerror', (e) => {
    errors.push(e.message)
    console.error(e)
  })
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 300))
  })
  const t = (txt) => page.getByText(txt, { exact: true }).first()
  const click = (txt) => t(txt).click()
  const state = () => page.evaluate(() => JSON.parse(localStorage.getItem('solid.v2')))
  const shot = async (name) => {
    if (process.env.SOLID_SHOTS) {
      await page.waitForTimeout(250)
      await page.screenshot({ path: join(process.env.SOLID_SHOTS, name + '.png') })
    }
  }
  try {
    await page.goto(process.env.SOLID_URL || server.resolvedUrls.local[0])
    await t('WebGPU').waitFor()
    const ready = () => page.locator('footer').filter({ hasText: '就绪' }).waitFor()
    const sample = async (name) => {
      await click('文件')
      await click(name)
      await click('确定')
      await ready()
    }

    const inspect = async (expected, name) => {
      await click('导出')
      await click('STEP 实体')
      const dialog = page.locator('.step-dialog')
      await dialog.locator('.step-data,.error').first().waitFor({ timeout: 20000 })
      assert.equal(await dialog.locator('.error').count(), 0, await dialog.innerText())
      const mass = parseFloat((await dialog.locator('.step-data b').nth(2).innerText()).replaceAll(',', ''))
      console.log('STEP', name ?? '参数修改后', mass, 'mm³')
      if (expected !== undefined) assert.ok(Math.abs(mass - expected) < 0.001, `expected ${expected}`)
      let bytes
      if (name) {
        const [dl] = await Promise.all([page.waitForEvent('download'), click('下载 STEP')])
        bytes = await readFile(await dl.path())
        assert.doesNotMatch(bytes.toString(), /B_SPLINE_SURFACE/)

        assert.match(bytes.toString(), /CYLINDRICAL_SURFACE/)
        assert.equal(bytes.toString().match(/MANIFOLD_SOLID_BREP\(/g)?.length, 1)

        if (process.env.SOLID_SHOTS) await writeFile(join(process.env.SOLID_SHOTS, name + '.step'), bytes)
      }
      await click('关闭')
      return bytes
    }
    const edit = page.locator('.editor')
    const tree = page.locator('.tree')
    const value = async (name, n) =>
      edit.locator('label').filter({ hasText: name }).locator('input[type=number]').fill(String(n))
    const accept = async () => {
      await edit.locator('.primary').click()
      await edit.waitFor({ state: 'hidden' })
      await ready()
    }

    const pi = Math.PI
    const tan = (a) => Math.tan((a * pi) / 180)
    const block = (w, d, h, t) => h * (w * d + (w + d) * t + (4 * t * t) / 3)

    const inset = (a, t) => t / Math.cos((a * pi) / 180)
    const housing = (a = 10, t = 3.5, b = 8) => {
      const k = tan(a),
        q = inset(a, t) - b * k
      const detail = b ? pi * (4 * 14 * (36 - 2.4 ** 2) - 2 * (36 * (b - 4) + 81 * 4)) : 0
      return block(116, 74, 40, k * 40) - block(116 - 2 * q, 74 - 2 * q, 40 - b, k * (40 - b)) + detail
    }
    const field = (name) => edit.getByRole('spinbutton', { name, exact: true })
    const mode = (name) => edit.getByRole('button', { name, exact: true })
    const diagram = edit.locator('.wall-diagram')
    const open = async (name) => {
      await tree.getByText(name, { exact: true }).dblclick()
      await diagram.waitFor()
      await page.mouse.move(975, 181)
    }
    const section = async (name) => {
      await mode('沿筋剖视').click()
      await diagram.waitFor()
      await shot(name)
    }
    const invalid = async (name, n, message) => {
      await field(name).fill(String(n))
      await edit.locator('.error').filter({ hasText: message }).waitFor()
      assert.ok(await edit.locator('.primary').isDisabled())
    }
    const row = async (label, expected) => {
      await edit
        .locator('.cut-inspector div')
        .filter({ hasText: label })
        .filter({ hasText: expected })
        .waitFor()
    }
    const fmt = (n) => String(+n.toFixed(3))

    await run({
      page,
      t,
      click,
      state,
      shot,
      ready,
      sample,
      inspect,
      edit,
      tree,
      value,
      accept,
      pi,
      tan,
      inset,
      housing,
      field,
      mode,
      open,
      section,
      invalid,
      row,
      fmt,
      diagram,
    })
    assert.equal(background, true)
    assert.deepEqual(errors, [])
  } catch (e) {
    console.error((await page.locator('body').innerText()).slice(-850))
    await page.screenshot({ path: join(process.env.SOLID_SHOTS || tmpdir(), name + '-failure.png') })
    throw e
  } finally {
    await browser.close()
    await server.close()
  }
}
