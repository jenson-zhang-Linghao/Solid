import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { chromium } from 'playwright-core'
import { preview } from 'vite'
import { createCloud } from '../server/cloud.mjs'
import { createNativeSolidWorks } from '../server/native-solidworks.mjs'
import { assertEnglish } from './language-assertions.mjs'
import { examplePdf, fixture, originalStep } from './native-solidworks-fixture.mjs'

const remote = process.env.SOLID_LANGUAGE_URL
const click = (root, name) => root.getByRole('button', { name, exact: true }).first().click()
const dialog = (page, name) => page.getByRole('dialog', { name, exact: true })
const ready = (page) => page.locator('footer').filter({ hasText: 'Ready' }).waitFor()
const upload = (name, value) => ({
  name,
  mimeType: 'application/octet-stream',
  buffer: Buffer.isBuffer(value) ? value : Buffer.from(JSON.stringify(value)),
})
const copy = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('solid.v2')))
const openCloud = (page) => page.getByTitle('Open cloud projects', { exact: true }).click()
const cloudPanel = (page) => dialog(page, 'Cloud projects')
const passwords = 'isolated-solid-test-password'
let browser, server, cloud, temp
const errors = []

function packageFixture(name) {
  const document = fixture(name)
  if (document.source.configuration) document.source.configuration = 'Standard'
  if (document.type === 'sldasm') {
    const names = ['Bracket-1', 'Pin-2', 'Plate-1']
    document.components = document.components.map((component, index) => ({
      ...component,
      name: names[index],
      file: names[index] + (index === 0 ? '.SLDASM' : '.SLDPRT'),
      configuration: index === 1 ? 'Long' : 'Standard',
    }))
    document.warnings = [
      'SolidWorks 打开警告码 4。',
      '有 1 个装配引用不可用。层级已保留，几何仅包含已解析的组件。',
      '有 2 个零件配置未能导出组件 STEP，可在浏览器补充独立 STEP。',
    ]
  } else if (document.type === 'slddrw') {
    document.sheets = document.sheets.map((sheet, index) => ({
      ...sheet,
      name: index ? 'Detail sheet' : 'Overview',
      views: sheet.views.map((view) => ({
        ...view,
        name: index ? 'Section A-A' : 'Front',
        model: index ? 'Pin.SLDPRT' : 'Bracket.SLDASM',
        configuration: index ? 'Long' : 'Standard',
      })),
    }))
    document.warnings = [
      '有 1 个视图的模型引用不可用。PDF 以 SolidWorks 能输出的图纸状态为准。',
      '部分结构化尺寸文字不可读取或超出上限。可在图纸 PDF 中核对标注。',
    ]
  }
  return document
}

async function makePage() {
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, locale: 'zh-CN' })
  const page = await context.newPage()
  page.setDefaultTimeout(22000)
  page.on('pageerror', (error) => errors.push(error.message))
  return page
}

async function download(page, root, label) {
  const [result] = await Promise.all([page.waitForEvent('download'), click(root, label)])
  return readFile(await result.path())
}

async function testBackup(page, site) {
  await page.goto(site.href)
  await ready(page)
  await page.waitForFunction(() => !!localStorage.getItem('solid.v2'))
  const baseline = await copy(page)
  await click(page, 'File')
  await click(page, 'Backup and recovery')
  const recovery = dialog(page, 'Backup and recovery')
  const source = recovery.getByLabel('Recovery source', { exact: true })
  const picker = recovery.getByLabel('Backup file', { exact: true })
  await source.getByRole('option', { name: /^Last valid save/ }).waitFor({ state: 'attached' })
  await assertEnglish(recovery, 'part recovery sources')
  const exported = JSON.parse(await download(page, recovery, 'Export project backup'))
  assert.equal(exported.entries[0].role, '当前编辑')
  assert(exported.entries.some((entry) => entry.role === '最后有效保存'))
  await picker.setInputFiles(upload('bad.solid-backup.json', Buffer.from('{')))
  await recovery.getByRole('alert').getByText('The backup is not a valid JSON file.', { exact: true }).waitFor()
  await picker.setInputFiles(upload('wrong-workspace.solid-backup.json', { ...exported, workspace: 'assembly' }))
  await recovery.getByRole('alert').getByText('The backup format or workspace does not match', { exact: true }).waitFor()
  await picker.setInputFiles(upload('bad-entry.solid-backup.json', { ...exported, entries: [null] }))
  await recovery.getByRole('alert').getByText('The backup contains invalid project data.', { exact: true }).waitFor()
  const restored = { ...baseline, name: 'Restored test part' }
  await picker.setInputFiles(upload('recovery.solid-backup.json', {
    ...exported, entries: [{ role: '未提交副本', document: restored }],
  }))
  const imported = source.getByRole('option', { name: 'Imported backup · Restored test part', exact: true })
  await imported.waitFor({ state: 'attached' })
  assert.equal(await source.inputValue(), await imported.getAttribute('value'))
  await assertEnglish(recovery, 'imported recovery copy')
  await click(recovery, 'Open recovery copy')
  await recovery.waitFor({ state: 'hidden' })
  await page.locator('.save-warning').getByText('Automatic saving paused · Save manually', { exact: true }).waitFor()
  assert.deepEqual(await copy(page), baseline)
  await page.locator('.save-warning').click()
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('solid.v2')).name === 'Restored test part')
  await click(page, 'File')
  await click(page, 'Backup and recovery')
  await source.getByRole('option', { name: /^Previous save/ }).waitFor({ state: 'attached' })
  await assertEnglish(recovery, 'previous recovery save')

  const assembly = new URL(site)
  assembly.hash = 'assembly'
  await page.goto(assembly.href)
  await click(page.locator('.assembly-app'), 'Backup and recovery')
  const assemblyRecovery = dialog(page, 'Backup and recovery')
  await assertEnglish(assemblyRecovery, 'assembly recovery sources')
  assert.equal(JSON.parse(await download(page, assemblyRecovery, 'Export project backup')).workspace, 'assembly')
}

async function testNative(page, site) {
  await page.goto(site.href)
  await ready(page)
  await click(page, 'File')
  await click(page, 'Import SolidWorks…')
  const panel = dialog(page, 'Import SolidWorks')
  const exchange = panel.getByLabel('SolidWorks exchange package', { exact: true })
  await panel.getByText(remote ? /The desktop bridge is disabled/ : /The Windows bridge is available/).waitFor()
  await assertEnglish(panel, 'SolidWorks file selection')
  await exchange.setInputFiles(upload('invalid.solidworks.json', Buffer.from('[')))
  await panel.getByRole('alert').getByText('The exchange package is not valid JSON.', { exact: true }).waitFor()

  const part = packageFixture('Fixture.SLDPRT')
  if (remote) await exchange.setInputFiles(upload('part.solidworks.json', part))
  else {
    await panel.getByLabel('Main SolidWorks file', { exact: true }).setInputFiles(upload(part.source.file, Buffer.from('fixture')))
    await click(panel, 'Import native file')
  }
  await panel.locator('.native-header span').getByText('Part', { exact: true }).waitFor()
  await panel.getByText(/Bounding box/).first().waitFor()
  await assertEnglish(panel, 'SolidWorks part preview')
  assert((await download(page, panel, 'Download precise STEP')).equals(originalStep))

  await click(panel, 'Choose another file')
  const assembly = packageFixture('Fixture.SLDASM')
  await exchange.setInputFiles(upload('assembly.solidworks.json', assembly))
  await panel.getByRole('navigation', { name: 'SolidWorks assembly hierarchy' }).waitFor()
  await click(panel, 'Expand Bracket-1')
  await click(panel, 'Pin-2')
  await panel.getByText('135 / -6 / 22 mm', { exact: true }).waitFor()
  await panel.getByText('SolidWorks open warning code 4.', { exact: true }).waitFor()
  await panel.getByText(/assembly references are unavailable/).waitFor()
  await panel.getByText(/part configurations could not export/).waitFor()
  await panel.locator('.native-editable summary').click()
  await assertEnglish(panel, 'SolidWorks assembly warnings and hierarchy')
  const component = panel.getByLabel('Component STEP', { exact: true })
  await component.setInputFiles(upload('component.txt', originalStep))
  await panel.getByRole('alert').getByText('Choose one component STEP file no larger than 20 MB').waitFor()
  await component.setInputFiles(upload('component.step', originalStep))
  await panel.getByText('Linked 1 instance', { exact: true }).waitFor()
  await assertEnglish(panel, 'SolidWorks component STEP binding')
  await click(panel, 'Undo last STEP link')
  assert.deepEqual(JSON.parse(await download(page, panel, 'Save exchange package')), assembly)

  await click(panel, 'Choose another file')
  const drawing = packageFixture('Fixture.SLDDRW')
  await exchange.setInputFiles(upload('drawing.solidworks.json', drawing))
  await panel.locator('.native-header span').getByText('Drawing', { exact: true }).waitFor()
  await click(panel, 'Detail sheet')
  await panel.getByText('Dimension text (1)', { exact: true }).click()
  await panel.getByText(/Ø 22 \+0\.20 -0\.10/).waitFor()
  await assertEnglish(panel, 'SolidWorks drawing warnings and dimensions')
  assert.match(await panel.getByTitle('SolidWorks drawing PDF', { exact: true }).getAttribute('src'), /#page=2$/)
  assert((await download(page, panel, 'Download drawing PDF')).equals(examplePdf()))

  await click(panel, 'Choose another file')
  const authored = { ...drawing, sheets: [{ ...drawing.sheets[0], name: '原始图纸名称' }] }
  await exchange.setInputFiles(upload('authored.solidworks.json', authored))
  await panel.getByRole('button', { name: '原始图纸名称', exact: true }).waitFor()
  assert.deepEqual(JSON.parse(await download(page, panel, 'Save exchange package')), authored)
}

async function account(page, username) {
  const panel = cloudPanel(page)
  await click(panel, 'Create account')
  await panel.getByLabel('Account', { exact: true }).fill(username)
  await panel.getByLabel('Password', { exact: true }).fill(passwords)
  await click(panel, 'Create account and sign in')
  await panel.locator('.cloud-account').getByText(username, { exact: true }).waitFor()
}

async function changeDiameter(page, diameter) {
  await ready(page)
  await page.locator('.tree').getByText('Four corner counterbore bosses', { exact: true }).dblclick()
  const editor = page.locator('.editor')
  await editor.getByLabel('Recess diameter', { exact: true }).fill(String(diameter))
  await click(editor, 'OK')
  await ready(page)
}

async function testCloud(site) {
  const owner = await makePage()
  const editor = await makePage()
  const guest = await makePage()
  try {
    await owner.goto(site.href)
    await ready(owner)
    await click(owner, 'File')
    await click(owner, 'Recessed-hole enclosure example')
    await click(owner, 'OK')
    await ready(owner)
    await openCloud(owner)
    const library = cloudPanel(owner)
    await library.getByLabel('Account', { exact: true }).fill('language-owner')
    await library.getByLabel('Password', { exact: true }).fill(passwords)
    await click(library, 'Sign in')
    await library.getByRole('alert').getByText('Incorrect username or password', { exact: true }).waitFor()
    await assertEnglish(library, 'cloud sign-in')
    await account(owner, 'language-owner')
    await click(library, 'Upload local project')
    await library.getByText('language-owner · Owner', { exact: true }).waitFor()
    await assertEnglish(library, 'uploaded cloud project and revision history')

    await editor.goto(site.href)
    await openCloud(editor)
    await account(editor, 'language-editor')
    const editing = cloudPanel(editor)
    await click(library, 'Members and sharing')
    await library.getByLabel('Member account', { exact: true }).fill('language-editor')
    await click(library, 'Set permissions')
    const member = library.locator('li').filter({ hasText: 'language-editor' })
    await member.getByText('Editable', { exact: true }).waitFor()
    await click(library, 'Share latest revision')
    const share = await library.getByLabel('Read-only share link', { exact: true }).inputValue()
    assert.equal(new URL(share).searchParams.get('lang'), 'en')
    await assertEnglish(library, 'cloud membership and sharing')
    await guest.goto(share)
    await guest.getByRole('heading', { name: 'Recessed-hole enclosure', exact: true }).waitFor()
    await assertEnglish(guest.locator('.cloud-reader'), 'shared cloud revision')

    await click(library, 'Open latest revision')
    await owner.getByTitle('Live parameter collaboration', { exact: true }).click()
    const live = dialog(owner, 'Live parameter collaboration')
    await live.getByLabel('Shared feature', { exact: true }).selectOption({ label: 'Four corner counterbore bosses' })
    await live.getByLabel('Shared parameter', { exact: true }).selectOption({ label: 'Recess diameter' })
    await live.getByLabel('New value', { exact: true }).fill('11')
    await click(live, 'Submit parameter edit')
    await live.getByText('Enter a different value', { exact: true }).waitFor()
    await assertEnglish(live, 'live cloud parameter controls and validation')
    await click(live, 'Close')
    await click(editing, 'Refresh projects')
    const project = editing.locator('.cloud-projects button').filter({ hasText: 'Recessed-hole enclosure' })
    await project.getByText('language-owner · Editable', { exact: true }).waitFor()
    await project.click()
    await click(editing, 'Open latest revision')
    await changeDiameter(owner, 12)
    await changeDiameter(editor, 10)
    await openCloud(owner)
    await click(library, 'Save cloud revision')
    await library.getByText('Cloud revision saved', { exact: true }).waitFor()

    const writes = '**/api/cloud/projects/*/revisions'
    let requestId
    const offline = async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      requestId = route.request().postDataJSON().requestId
      await route.abort()
    }
    await editor.route(writes, offline)
    await openCloud(editor)
    await click(editing, 'Save cloud revision')
    await editing.getByRole('alert').getByText(/The pending revision is saved locally/).waitFor()
    const queued = editing.getByRole('list', { name: 'Pending cloud revision', exact: true })
    await queued.waitFor()
    await assertEnglish(editing, 'cloud draft and queued revision after a failed save')
    assert.equal(JSON.parse(await download(editor, queued, 'Download queued project')).features.find((f) => f.kind === 'mountPost').p.head, 10)
    await editor.unroute(writes, offline)
    const retried = editor.waitForRequest((req) => req.method() === 'POST' && req.url().endsWith('/revisions'))
    await click(queued, 'Retry submission')
    assert.equal((await retried).postDataJSON().requestId, requestId)
    await editing.getByText(/Retry completed. Your edits were kept as a conflict copy/).waitFor()

    const conflict = editing.locator('li').filter({ hasText: 'Conflict copy' })
    await click(conflict, 'Preview merge')
    const merge = editing.getByLabel('Merge preview', { exact: true })
    await merge.getByText(/Recess diameter/).waitFor()
    await assertEnglish(editing, 'cloud conflict resolution and merge preview')
    await click(editing, 'Close preview')
    const original = editing.locator('li').filter({ hasText: 'Revision 1 · Initial upload' })
    await click(original, 'Compare with latest')
    const comparison = editing.locator('.cloud-comparison')
    await comparison.getByText(/Changed · Four corner counterbore bosses · Recess diameter 11 → 12/).waitFor()
    await assertEnglish(editing, 'cloud revision comparison')
    await click(original, 'Restore this revision')
    await editing.waitFor({ state: 'hidden' })
    await openCloud(editor)
    await editing.getByText(/Revision 4 · Restore older revision/).waitFor()

    await click(library, 'Members and sharing')
    await click(library, 'Revoke link')
    await library.getByRole('button', { name: 'Revoke link', exact: true }).waitFor({ state: 'detached' })
    await guest.reload()
    await guest.getByRole('alert').getByText('The link was revoked or does not exist', { exact: true }).waitFor()
    await assertEnglish(guest.locator('.cloud-reader'), 'revoked cloud share')
  } finally {
    await Promise.all([owner.context().close(), editor.context().close(), guest.context().close()])
  }
}

try {
  if (!remote) {
    temp = await mkdtemp(join(tmpdir(), 'solid-service-language-'))
    cloud = createCloud({ file: join(temp, 'test.sqlite') })
    const native = createNativeSolidWorks({
      convert: async (input, output) => {
        await writeFile(output, JSON.stringify(packageFixture(basename(input))))
      },
    })
    server = await preview({
      configFile: false,
      preview: { host: '127.0.0.1', port: 0 },
      plugins: [{
        name: 'test-services',
        configurePreviewServer(previewServer) {
          previewServer.middlewares.use((req, res, next) => native.handle(req, res, () => cloud.handle(req, res, next)))
        },
      }],
    })
  }
  const site = new URL(remote ?? server.resolvedUrls.local[0])
  site.searchParams.set('lang', 'en')
  browser = await chromium.launch({ channel: 'chrome' })
  for (const [label, test] of [['Part and assembly backup and recovery', testBackup], ['SolidWorks import', testNative]]) {
    const page = await makePage()
    try {
      await test(page, site)
      console.log(label + ': English checks passed')
    } catch (error) {
      console.error((await page.locator('body').innerText()).slice(-4000))
      throw error
    } finally {
      await page.context().close()
    }
  }
  if (!remote) {
    await testCloud(site)
    console.log('Self-hosted cloud projects: English checks passed')
  }
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  await server?.close()
  cloud?.close()
  if (temp) await rm(temp, { recursive: true, force: true })
}
