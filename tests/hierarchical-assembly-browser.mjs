import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { preview } from 'vite'
import { originalStep } from './native-solidworks-fixture.mjs'

const server = await preview({ preview: { host: '127.0.0.1', port: 0 } })
const browser = await chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage({ viewport: { width: 1480, height: 980 } })
  page.setDefaultTimeout(25000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const app = page.locator('.assembly-app')
  const tree = app.getByRole('complementary', { name: '装配结构' })
  const properties = app.getByRole('complementary', { name: '实例属性' })
  const drawing = app.getByRole('dialog', { name: '装配工程图' })
  const click = (text, root = app) => root.getByRole('button', { name: text, exact: true }).first().click()
  const saved = () => app.getByText('已保存到本机', { exact: true }).waitFor()
  const file = (name, doc) => ({
    name,
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(doc)),
  })
  const chooseGroup = (name) => click('选择子装配 ' + name, tree)
  const choosePart = (name) => click('选择实例 ' + name, tree)
  async function downloadFile(label, root = app) {
    const [file] = await Promise.all([page.waitForEvent('download'), click(label, root)])
    return file
  }
  const download = async (label, root) => readFile(await (await downloadFile(label, root)).path(), 'utf8')
  const assembly = async () => JSON.parse(await download('导出装配'))
  async function renameGroup(name) {
    const input = properties.getByLabel('子装配名称')
    await input.fill(name)
    await input.press('Enter')
    await chooseGroup(name)
  }
  async function move(x) {
    await properties.getByLabel('位置 X').fill(String(x))
    await click('应用位置', properties)
    await saved()
  }
  async function inspect(text) {
    await click('干涉检查')
    await properties.getByText(text, { exact: true }).waitFor()
  }
  async function previewPaths() {
    const lines = drawing.locator('svg[role=img] polyline[data-view=front]')
    const stage = drawing.locator('.drawing-stage')
    await stage.locator('svg[role="img"], [role="alert"]').first().waitFor({ timeout: 55000 })
      .catch((e) => { throw Error('工程图预览超时 · ' + e.message) })
    const failure = await stage.getByRole('alert').allTextContents()
    assert.deepEqual(failure, [], failure.join(' · '))
    await lines.first().waitFor({ state: 'attached' })
    return lines.evaluateAll((all) => all.map((line) => line.getAttribute('points')).join('/'))
  }

  await page.goto(server.resolvedUrls.local[0] + '#assembly')
  await click('支座与轴套示例')
  await saved()
  const legacy = await assembly()
  assert.equal(legacy.schemaVersion, 2)
  delete legacy.groups
  delete legacy.pages
  legacy.schemaVersion = 1
  legacy.name = '定位子装配'
  await app.getByLabel('打开装配文件').setInputFiles(file('legacy.solid-assembly.json', legacy))
  await page.waitForFunction(() => document.querySelector('[aria-label="装配名称"]')?.value === '定位子装配')
  await saved()
  const migrated = await assembly()
  assert.equal(migrated.schemaVersion, 2)
  assert.deepEqual(migrated.mates, legacy.mates)
  assert.deepEqual(migrated.instances, legacy.instances)

  await click('新建')
  const source = file('legacy.solid-assembly.json', legacy)
  await app.getByLabel('打开子装配文件').setInputFiles(source)
  await chooseGroup('定位子装配')
  await renameGroup('左座')
  const firstLevel = await assembly()
  await click('新建')
  await app
    .getByLabel('打开子装配文件')
    .setInputFiles(file('nested.solid-assembly.json', { ...firstLevel, name: '左分支' }))
  await chooseGroup('左分支')
  await renameGroup('总成')
  await app.getByLabel('打开子装配文件').setInputFiles(source)
  await chooseGroup('定位子装配')
  await renameGroup('右座')

  await inspect('发现 3 对体积干涉')
  const pair = properties.getByRole('button', { name: /总成 \/ 左座.*↔.*总成 \/ 右座/ }).first()
  await pair.click()
  assert.equal(await pair.getAttribute('aria-pressed'), 'true')
  await chooseGroup('右座')
  await move(110)
  await inspect('未发现体积干涉')
  await click('关闭干涉结果', properties)
  const nested = await assembly()
  assert.equal(nested.groups.length, 3)
  assert.equal(nested.revisions.length, legacy.revisions.length)
  const right = nested.groups.find((group) => group.name === '右座')
  assert.ok(
    nested.instances.filter((item) => item.parent === right.id).every((item) => item.position[0] === 110),
  )
  await page.reload()
  await chooseGroup('右座')
  assert.equal(await properties.getByLabel('位置 X').inputValue(), '110')

  await click('物料清单')
  const bom = app.getByRole('dialog', { name: '物料清单' })
  const table = bom.getByRole('table')
  assert.equal(await table.getByRole('row', { name: /ASM-102 轴套 A 默认 2/ }).count(), 1)
  await bom.getByLabel('清单视图').selectOption('tree')
  await table.getByRole('row', { name: /总成 \/ 左座 ASM-102 轴套 A 默认 1/ }).waitFor()
  await table.getByRole('row', { name: /总成 \/ 右座 ASM-102 轴套 A 默认 1/ }).waitFor()
  assert.match(await download('下载 CSV', bom), /"总成 \/ 右座","ASM-102","轴套","A","默认",1/)
  await click('关闭', bom)
  console.log('旧格式迁移、子装配嵌套和重开、分组移动、跨层干涉与两种 BOM 通过')

  const rightBush = nested.instances.find((i) => i.parent === right.id && i.name === '轴套')
  const rightShaft = nested.instances.find((i) => i.parent === right.id && i.name === '导向轴')
  const fromRight = (name) =>
    tree
      .getByRole('button', { name: '选择实例 ' + name, exact: true })
      .last()
      .click()
  await click('装配工程图')
  await click('添加图页', drawing)
  await drawing.getByLabel('纸张').selectOption('A3')
  const totalLines = await previewPaths()
  assert.ok(totalLines.length > 100)
  await click('添加图页', drawing)
  await drawing.getByLabel('图页来源').selectOption(String(rightShaft.id))
  const shaftA = await previewPaths()
  await click('添加图页', drawing)
  await drawing.getByLabel('图页来源').selectOption(String(rightBush.id))
  await previewPaths()
  await click('添加孔径', drawing)
  await drawing
    .locator('svg text')
    .filter({ hasText: /Ø16\.2/ })
    .waitFor()
  await click('关闭装配工程图', drawing)
  await fromRight('导向轴')
  await properties.getByLabel('零件修订').selectOption('shaft-b')
  await fromRight('轴套')
  await click('登记替换修订', properties)
  const replacement = app.getByRole('dialog', { name: '登记替换修订' })
  const changedPart = structuredClone(legacy.revisions.find((r) => r.id === 'bushing-a').part)
  changedPart.features[1].id = 3
  changedPart.features[1].p.diameter = 16.6
  await app.getByLabel('打开零件文件').setInputFiles(file('bushing-b.solid.json', changedPart))
  await replacement.getByLabel('修订号').fill('B')
  await click('登记并替换', replacement)
  await tree.getByText('引用失联 · 待修复', { exact: true }).waitFor()
  const changed = await assembly()
  assert.equal(changed.instances.length, nested.instances.length)
  assert.equal(changed.instances.find((i) => i.id === rightBush.id).parent, right.id)
  assert.equal(changed.mates.length, nested.mates.length)
  const lost = changed.mates.find((m) => m.a.instance === rightBush.id && m.b.instance === rightShaft.id)
  await tree.getByTitle('编辑配合 ' + lost.id).click()
  const mate = app.getByRole('dialog', { name: '编辑配合' })
  await mate.getByLabel('引用 A').selectOption('edge:3/2/0/entry')
  await click('应用配合', mate)
  await mate.waitFor({ state: 'hidden' })
  assert.equal(await tree.getByText('引用失联 · 待修复').count(), 0)

  await click('装配工程图')
  const pages = drawing.getByLabel('图页', { exact: true })
  const pageIds = await pages
    .locator('option')
    .evaluateAll((options) => options.map((option) => option.value))
  await pages.selectOption(pageIds[1])
  assert.notEqual(await previewPaths(), shaftA)
  await pages.selectOption(pageIds[2])
  await previewPaths()
  const missing = drawing.getByLabel('关联标注 1', { exact: true })
  assert.equal(await missing.inputValue(), '')
  await missing.selectOption('3/2/0/entry')
  await drawing
    .locator('svg text')
    .filter({ hasText: /Ø16\.6/ })
    .waitFor()
  await click('上移', drawing)
  assert.deepEqual(
    await pages.locator('option').evaluateAll((options) => options.map((option) => option.value)),
    [pageIds[0], pageIds[2], pageIds[1]],
  )
  const pdfFile = await downloadFile('导出整套 PDF', drawing)
  const pdf = await readFile(await pdfFile.path(), 'utf8')
  assert.match(pdf, /\/Type \/Pages \/Count 3 /)
  assert.equal((pdf.match(/\/Type \/Page /g) ?? []).length, 3)
  assert.match(pdf, /\/MediaBox \[0 0 1190\.55118 841\.88976\]/)
  assert.match(pdf, /\/MediaBox \[0 0 841\.88976 595\.27559\]/)
  await click('关闭装配工程图', drawing)
  if (process.env.SOLID_WORKFLOW_EVIDENCE) {
    const directory = join(process.env.SOLID_WORKFLOW_EVIDENCE, 'nested-assembly')
    await mkdir(directory, { recursive: true })
    await (await downloadFile('导出装配')).saveAs(join(directory, 'nested-assembly.solid-assembly.json'))
    await pdfFile.saveAs(join(directory, 'nested-assembly.pdf'))
  }
  await saved()
  await page.reload()
  await click('装配工程图')
  await drawing.getByLabel('图页', { exact: true }).selectOption(pageIds[2])
  await drawing
    .locator('svg text')
    .filter({ hasText: /Ø16\.6/ })
    .waitFor()
  await click('关闭装配工程图', drawing)
  console.log('登记替换修订、修复配合及关联标注、精确总装与零件图、多页 PDF 与重开通过')

  await click('返回零件')
  await click('文件', page)
  await click('导入 SolidWorks…', page)
  const native = page.getByRole('dialog', { name: '导入 SolidWorks', exact: true })
  const t = (x) => [0, 1, 0, -1, 0, 0, 0, 0, 1, x, 0, 0, 1]
  const node = (id, parent, file, name, kind, state, transform) => ({
    id,
    parent,
    file,
    name,
    kind,
    state,
    transform,
    configuration: '工作配置',
  })
  const exchange = {
    format: 'solid-native-solidworks',
    schemaVersion: 1,
    type: 'sldasm',
    warnings: ['便携验收夹具'],
    source: { file: '旋转装配.sldasm', configuration: '工作配置', version: 'fixture' },
    components: [
      node(1, 0, '装配组.sldasm', '装配组', 'assembly', 'resolved', t(126)),
      node(2, 1, '零件.sldprt', '零件一', 'part', 'resolved', t(126)),
      node(3, 0, '零件.sldprt', '零件二', 'part', 'hidden', t(182)),
      node(4, 1, '压缩.sldprt', '压缩件', 'part', 'suppressed'),
    ],
  }
  await native.getByLabel('SolidWorks 交换包').setInputFiles(file('fixture.solidworks.json', exchange))
  await native.getByText('可编辑装配 · 0 / 2 个实例已绑定 STEP', { exact: true }).click()
  assert.equal(await native.getByRole('button', { name: '转入可编辑装配' }).isDisabled(), true)
  await native.getByRole('checkbox', { name: /同时绑定/ }).check()
  await native.getByLabel('组件 STEP', { exact: true }).setInputFiles({
    name: 'component.step',
    mimeType: 'model/step',
    buffer: originalStep,
  })
  await native.getByText('可编辑装配 · 2 / 2 个实例已绑定 STEP', { exact: true }).waitFor()
  const portable = JSON.parse(await download('保存交换包', native))
  assert.deepEqual(portable.definitions[0].instances, [2, 3])
  await click('另选文件', native)
  await native.getByLabel('SolidWorks 交换包').setInputFiles(file('bound.solidworks.json', portable))
  await native.getByText('可编辑装配 · 2 / 2 个实例已绑定 STEP', { exact: true }).click()
  await click('转入可编辑装配', native)
  await saved()
  await app.getByText(/已转入 2 个可编辑实例.*压缩组件/).waitFor()
  const converted = await assembly()
  assert.deepEqual(
    converted.groups.map((g) => g.id),
    [1],
  )
  assert.equal(converted.revisions.length, 1)
  assert.equal(converted.revisions[0].part.features[0].kind, 'stepBase')
  assert.equal(converted.revisions[0].part.nativeSource.configuration, '工作配置')
  assert.equal(converted.instances[0].parent, 1)
  assert.equal(converted.instances[1].hidden, true)
  assert.deepEqual(converted.instances[0].position, [126, 0, 0])
  assert.ok(Math.abs(converted.instances[0].rotation[2] - Math.SQRT1_2) < 1e-10)
  assert.ok(Math.abs(converted.instances[0].rotation[3] - Math.SQRT1_2) < 1e-10)
  await choosePart('零件二')
  await move(220)
  await page.reload()
  await choosePart('零件二')
  assert.equal(await properties.getByLabel('位置 X').inputValue(), '220')
  await click('添加配合')
  const newMate = app.getByRole('dialog', { name: '添加配合' })
  await newMate.getByLabel('实例 A').selectOption('2')
  await newMate.getByLabel('实例 B').selectOption('3')
  await newMate.getByLabel('引用 A').selectOption('axis:Z')
  await newMate.getByLabel('引用 B').selectOption('axis:Z')
  await click('应用配合', newMate)
  await newMate.waitFor({ state: 'hidden' })
  assert.equal((await assembly()).mates.length, 1)
  await click('切换上次装配')
  await saved()
  assert.equal((await assembly()).pages.length, 3)
  await click('切换上次装配')
  await saved()
  assert.equal((await assembly()).mates.length, 1)
  assert.deepEqual(errors, [])
  console.log('便携 SLDASM 逐组件 STEP 绑定、去重、旋转、压缩/隐藏、编辑重开和新增配合通过')
} finally {
  await browser.close()
  await new Promise((resolve) => server.httpServer.close(resolve))
}
