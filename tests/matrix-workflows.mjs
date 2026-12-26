import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { performance } from 'node:perf_hooks'
import { drawingAssembly, legacyAssembly, legacyPart } from './fixtures/release-matrix/documents.mjs'

const fixtures = {
  part: ['legacy-part.json', legacyPart],
  assembly: ['legacy.solid-assembly.json', legacyAssembly],
  drawing: ['drawing-book.solid-assembly.json', drawingAssembly],
}
export const matrixFixtures = Object.fromEntries(
  Object.entries(fixtures).map(([name, [file, doc]]) => [
    name,
    {
      file,
      schema: doc.schemaVersion,
      sha256: createHash('sha256').update(JSON.stringify(doc)).digest('hex'),
    },
  ]),
)

export async function checkWorkflows(page, url, row) {
  page.setDefaultTimeout(16000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const button = (root, name) => root.getByRole('button', { name, exact: true }).first()
  const click = (root, name) => button(root, name).click()
  const write = (input, [name, doc]) =>
    input.setInputFiles({
      name,
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(doc)),
    })
  const download = async (root, name) => {
    const [file] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), click(root, name)])
    return readFile(await file.path())
  }
  const readPart = () => page.evaluate(() => JSON.parse(localStorage.getItem('solid.v2')))
  const readAssembly = async () => JSON.parse(await download(app, '导出装配'))
  const ready = () => page.locator('footer').filter({ hasText: '就绪' }).waitFor()
  const saved = () => app.getByText('已保存到本机', { exact: true }).waitFor()
  const app = page.locator('.assembly-app')
  const props = app.getByRole('complementary', { name: '实例属性' })
  const pages = app.getByRole('dialog', { name: '装配工程图', exact: true })
  const backendPattern = /^(WebGPU|WebGL 2)$/
  const observe = async (name, selector) => {
    const label = page.locator(selector).filter({
      hasText: /^(WebGPU|WebGL 2|初始化失败|无法初始化三维视口)$/,
    })
    await label.waitFor()
    const actual = (await label.innerText()).trim()
    row.actualBackends[name] = actual
    assert.match(actual, backendPattern, name + ' · ' + actual)
    return actual
  }
  async function check(name, run) {
    const start = performance.now()
    try {
      const evidence = await run()
      row.checks.push({ name, status: 'passed', elapsedMs: Math.round(performance.now() - start), evidence })
    } catch (error) {
      row.checks.push({ name, status: 'failed', elapsedMs: Math.round(performance.now() - start) })
      throw error
    }
  }
  await check('零件打开、迁移、编辑、重开与导出', async () => {
    await page.goto(url)
    row.webgpuApiVisible = await page.evaluate(() => typeof navigator.gpu !== 'undefined')
    await observe('part', 'footer .backend')
    await ready()
    await write(page.locator('main > input[type=file]'), fixtures.part)
    const tree = page.locator('.tree')
    await tree.getByText(legacyPart.name, { exact: true }).waitFor()
    await tree.getByText('矩阵基体', { exact: true }).dblclick()
    const editor = page.locator('.editor')
    const width = editor.locator('label').filter({ hasText: '宽度' }).locator('input[type=number]')
    await width.fill('42')
    await click(editor, '确定')
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('solid.v2'))?.features[0]?.p.w === 42)
    await page.reload()
    await ready()
    assert.equal(await observe('partReload', 'footer .backend'), row.actualBackends.part)
    const restored = await readPart()
    assert.equal(restored.schemaVersion, 2)
    assert.deepEqual(restored.features[0].p, { ...legacyPart.features[0].p, w: 42 })
    await click(page, '导出')
    assert.deepEqual(JSON.parse(await download(page, '工程文件 JSON')), restored)
    await click(page, '导出')
    await click(page, 'STEP 实体')
    const step = page.locator('.step-dialog')
    await step.locator('.step-data, .error').first().waitFor({ timeout: 55000 })
    assert.equal(await step.locator('.error').count(), 0, await step.innerText())
    assert.equal(Number(await step.locator('.step-data b').first().innerText()), 1)
    assert.equal(
      Number.parseFloat((await step.locator('.step-data b').nth(2).innerText()).replaceAll(',', '')),
      16128,
    )
    assert.match((await download(step, '下载 STEP')).toString('utf8'), /MANIFOLD_SOLID_BREP/)
    await click(step, '关闭')
    return { sourceSchema: 1, savedSchema: restored.schemaVersion, widthMm: 42, stepVolumeMm3: 16128 }
  })
  await check('装配打开、迁移、定位、重开与导出', async () => {
    await click(page, '文件')
    await click(page, '装配工作台')
    await observe('assembly', '.assembly-backend')
    await write(app.getByLabel('打开装配文件', { exact: true }), fixtures.assembly)
    await click(app, '选择实例 可移定位块')
    await props.getByLabel('位置 X', { exact: true }).fill('74')
    await click(props, '应用位置')
    await saved()
    const changed = await readAssembly()
    assert.equal(changed.schemaVersion, 2)
    assert.deepEqual(changed.instances[1].position, [74, 0, 0])
    assert.deepEqual(
      changed.instances.map((instance) => instance.configuration),
      legacyAssembly.instances.map((instance) => instance.configuration),
    )
    assert.deepEqual(changed.mates, legacyAssembly.mates)
    await page.reload()
    assert.equal(await observe('assemblyReload', '.assembly-backend'), row.actualBackends.assembly)
    await click(app, '选择实例 可移定位块')
    assert.equal(await props.getByLabel('位置 X', { exact: true }).inputValue(), '74')
    assert.deepEqual(await readAssembly(), changed)
    return {
      sourceSchema: 1,
      savedSchema: 2,
      instances: changed.instances.length,
      mates: changed.mates.length,
    }
  })
  await check('多页工程图打开、编辑、重开与 PDF 导出', async () => {
    await write(app.getByLabel('打开装配文件', { exact: true }), fixtures.drawing)
    await page.waitForFunction(
      (name) => document.querySelector('[aria-label="装配名称"]')?.value === name,
      drawingAssembly.name,
    )
    await click(app, '装配工程图')
    const pagePicker = () => pages.getByLabel('图页', { exact: true })
    const preview = async () => {
      const stage = pages.locator('.drawing-stage')
      await stage.locator('svg[role="img"], [role="alert"]').first().waitFor({ timeout: 55000 })
      assert.deepEqual(await stage.getByRole('alert').allTextContents(), [])
      assert.ok((await stage.locator('polyline[data-view=front]').count()) > 0)
    }
    await preview()
    await pagePicker().selectOption('5')
    await preview()
    await pages.getByLabel('出图比例').selectOption('1:1')
    await click(pages, '关闭装配工程图')
    await saved()
    await page.reload()
    await click(app, '装配工程图')
    await pagePicker().selectOption('5')
    await preview()
    assert.equal(await pages.getByLabel('出图比例').inputValue(), '1:1')
    const pdf = (await download(pages, '导出整套 PDF')).toString('latin1')
    assert.match(pdf, /^%PDF-/)
    assert.match(pdf, /\/Type \/Pages \/Count 2 /)
    assert.match(pdf, /\/MediaBox \[0 0 841\.88976 595\.27559\]/)
    assert.match(pdf, /\/MediaBox \[0 0 1190\.55118 841\.88976\]/)
    await click(pages, '关闭装配工程图')
    const changed = await readAssembly()
    assert.equal(changed.pages[1].instance, 2)
    assert.equal(changed.pages[1].sheet.scale, '1:1')
    return { pages: 2, paper: ['A4', 'A3'], detailScale: '1:1' }
  })
  await check('实际渲染后端与浏览器异常检查', async () => {
    for (const [view, value] of Object.entries(row.actualBackends))
      assert.equal(value, row.expectedBackend, view + ' · 实际后端 ' + value)
    if (row.mode === 'webgl2') assert.equal(row.webgpuApiVisible, false)
    assert.deepEqual(errors, [])
    return { ...row.actualBackends }
  })
}
