import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { legacyAssembly } from './fixtures/release-matrix/documents.mjs'

const dir = await mkdtemp(join(tmpdir(), 'solid-recovery-browser-'))
const server = spawn(process.execPath, ['server/start.mjs'], {
  env: { ...process.env, SOLID_CLOUD_DB: join(dir, 'workspace.sqlite'), PORT: '0', HOST: '127.0.0.1' },
  stdio: ['ignore', 'pipe', 'inherit'],
})
const legacy = {
  schemaVersion: 1,
  unit: 'mm',
  name: '旧版恢复样件',
  material: 0,
  features: [
    { id: 1, kind: 'box', name: '恢复基体', p: { plane: 1, x: 0, y: 0, w: 42, d: 32, offset: 0, h: 10 } },
  ],
}
const click = (root, name) => root.getByRole('button', { name, exact: true }).first().click()
const ready = (page) => page.locator('footer').filter({ hasText: '就绪' }).waitFor()
const dialog = (page, label) => page.getByRole('dialog', { name: label, exact: true })
const upload = (name, data) => ({
  name,
  mimeType: 'application/json',
  buffer: Buffer.from(JSON.stringify(data)),
})
const partRaw = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('solid.v2')))
async function waitHeight(page, height) {
  await page.waitForFunction(
    (h) => JSON.parse(localStorage.getItem('solid.v2'))?.features[0]?.p.h === h,
    height,
  )
}
async function changeHeight(page, value) {
  await page.locator('.tree').getByText('恢复基体', { exact: true }).dblclick()
  const editor = page.locator('.editor')
  await editor.getByLabel('高度').fill(String(value))
  await click(editor, '确定')
  await ready(page)
}
async function exported(page, root, label) {
  const [file] = await Promise.all([page.waitForEvent('download'), click(root, label)])
  return JSON.parse(await readFile(await file.path(), 'utf8'))
}
async function partRecovery(page) {
  await click(page, '文件')
  await click(page, '备份与恢复')
  return dialog(page, '备份与恢复')
}
async function selectRole(panel, role) {
  const select = panel.getByLabel('恢复来源', { exact: true })
  const option = select.getByRole('option', { name: new RegExp('^' + role) }).first()
  await option.waitFor({ state: 'attached' })
  await select.selectOption(await option.getAttribute('value'))
}
function hasCopy(pack, role, height) {
  return pack.entries.some((e) => e.role === role && e.document.features[0].p.h === height)
}
async function assemblyStore(page, document) {
  return page.evaluate(
    (value) =>
      new Promise((resolve, reject) => {
        const request = indexedDB.open('solid.library', 1)
        request.onerror = () => reject(request.error)
        request.onsuccess = () => {
          const db = request.result
          const tx = db.transaction('workspace', value === undefined ? 'readonly' : 'readwrite')
          const store = tx.objectStore('workspace')
          const op =
            value === undefined
              ? store.get('solid.assembly.active')
              : store.put(JSON.stringify(value), 'solid.assembly.active')
          tx.onabort = () => reject(tx.error)
          tx.oncomplete = () => {
            db.close()
            resolve(value === undefined && op.result ? JSON.parse(op.result) : null)
          }
        }
      }),
    document,
  )
}
async function renameAssembly(page, name) {
  const field = page.locator('.assembly-app').getByLabel('装配名称', { exact: true })
  await field.fill(name)
  await field.press('Enter')
}

let browser
try {
  const url = await new Promise((resolve, reject) => {
    let output = ''
    server.once('error', reject)
    server.once('exit', (code) => reject(Error('工程服务退出 ' + code)))
    server.stdout.on('data', (chunk) => {
      output += chunk
      const match = output.match(/http:\/\/127\.0\.0\.1:\d+/)
      if (match) resolve(match[0])
    })
  })
  browser = await chromium.launch({ channel: 'chrome' })
  const errors = []
  async function tab(context, path = '') {
    const page = await context.newPage()
    page.setDefaultTimeout(20000)
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto(url + path)
    return page
  }
  const local = await browser.newContext({ viewport: { width: 1480, height: 980 } })
  const a = await tab(local)
  await ready(a)
  await a.waitForFunction(() => !!localStorage.getItem('solid.v2'))
  await a.evaluate((value) => {
    localStorage.setItem('solid.v1', JSON.stringify(value))
    localStorage.removeItem('solid.v2')
    localStorage.removeItem('solid.v2.previous')
  }, legacy)
  await a.reload()
  await waitHeight(a, 10)
  assert.equal((await partRaw(a)).schemaVersion, 2)
  assert.equal(await a.evaluate(() => JSON.parse(localStorage.getItem('solid.v1')).schemaVersion), 1)
  const b = await tab(local)
  await ready(b)
  await changeHeight(a, 13)
  await waitHeight(a, 13)
  await changeHeight(b, 17)
  await b.getByText(/零件已在其他窗口更新/).waitFor()
  assert.equal((await partRaw(b)).features[0].p.h, 13)
  await b.reload()
  await waitHeight(b, 13)
  let panel = await partRecovery(b)
  await selectRole(panel, '未提交副本')
  const pack = await exported(b, panel, '导出工程备份')
  assert.ok(hasCopy(pack, '最后有效保存', 13))
  assert.ok(hasCopy(pack, '未提交副本', 17))
  await click(panel, '打开恢复副本')
  await panel.waitFor({ state: 'hidden' })
  assert.equal((await partRaw(b)).features[0].p.h, 13)
  await b.locator('.save-warning').click()
  await waitHeight(b, 17)
  console.log('v1 零件升级，跨窗口冲突保留生效存档和未提交副本，恢复后可手动保存通过')

  await b.evaluate(() => {
    const set = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (key === 'solid.v2') throw new DOMException('Injected quota', 'QuotaExceededError')
      return set.call(this, key, value)
    }
  })
  await changeHeight(b, 21)
  await b.locator('.save-warning').waitFor()
  assert.equal((await partRaw(b)).features[0].p.h, 17)
  await b.reload()
  await waitHeight(b, 17)
  panel = await partRecovery(b)
  const quota = await exported(b, panel, '导出工程备份')
  assert.ok(hasCopy(quota, '最后有效保存', 17))
  assert.ok(hasCopy(quota, '未提交副本', 21))
  const portable = await browser.newContext()
  const imported = await tab(portable)
  await ready(imported)
  await imported.waitForFunction(() => !!localStorage.getItem('solid.v2'))
  const baseline = await partRaw(imported)
  const restore = await partRecovery(imported)
  await restore.getByLabel('备份文件').setInputFiles(upload('quota.solid-backup.json', quota))
  const choices = restore.getByLabel('恢复来源').getByRole('option', { name: /^导入备份/ })
  await choices.last().waitFor({ state: 'attached' })
  const index = quota.entries.findIndex((e) => e.role === '未提交副本' && e.document.features[0].p.h === 21)
  await restore.getByLabel('恢复来源').selectOption(await choices.nth(index).getAttribute('value'))
  await click(restore, '打开恢复副本')
  await restore.waitFor({ state: 'hidden' })
  assert.deepEqual(await partRaw(imported), baseline)
  await imported.locator('.save-warning').click()
  await waitHeight(imported, 21)
  console.log('localStorage 配额用尽后从磁盘备份在全新浏览器上下文恢复通过')

  const candidate = JSON.parse(
    await readFile(new URL('../examples/parting-shell.json', import.meta.url), 'utf8'),
  )
  const legacyBackup = await partRecovery(imported)
  await legacyBackup.getByLabel('备份文件').setInputFiles(
    upload('v085.solid-backup.json', {
      kind: 'solid-workspace-backup',
      schemaVersion: 1,
      workspace: 'part',
      entries: [{ role: '最后有效保存', document: candidate }],
    }),
  )
  await selectRole(legacyBackup, '导入备份')
  await click(legacyBackup, '打开恢复副本')
  await legacyBackup.waitFor({ state: 'hidden' })
  await imported.locator('.save-warning').click()
  await imported.waitForFunction(
    (name) => JSON.parse(localStorage.getItem('solid.v2'))?.name === name,
    candidate.name,
  )
  assert.deepEqual((await partRaw(imported)).features, candidate.features)
  console.log('v0.85 发布候选样件从备份重建并保留高级建模历史通过')

  await assemblyStore(a, legacyAssembly)
  const c = await tab(local, '#assembly')
  await c.waitForFunction(() =>
    document.querySelector('.assembly-footer')?.textContent.includes('已保存到本机'),
  )
  assert.equal((await assemblyStore(c)).schemaVersion, 2)
  const d = await tab(local, '#assembly')
  await d.locator('.assembly-footer').getByText('已保存到本机').waitFor()
  await renameAssembly(c, '已提交装配')
  await c.locator('.assembly-footer').getByText('已保存到本机').waitFor()
  await renameAssembly(d, '并发装配副本')
  await d
    .locator('.assembly-footer')
    .getByText(/其他窗口更新/)
    .waitFor()
  assert.equal((await assemblyStore(c)).name, '已提交装配')
  await c.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (value, key) {
      if (key === 'solid.assembly.active') {
        this.transaction.abort()
        return
      }
      return put.call(this, value, key)
    }
  })
  await renameAssembly(c, '装配写入中断')
  await c
    .locator('.assembly-footer')
    .getByText(/装配保存已取消|AbortError/)
    .waitFor()
  assert.equal((await assemblyStore(c)).name, '已提交装配')
  await c.reload()
  await c.locator('.assembly-footer').getByText('已保存到本机').waitFor()
  await click(c.locator('.assembly-app'), '备份与恢复')
  const assemblyPanel = c.getByRole('dialog', { name: '备份与恢复', exact: true })
  const backup = await exported(c, assemblyPanel, '导出工程备份')
  for (const title of ['已提交装配', '并发装配副本', '装配写入中断'])
    assert.ok(
      backup.entries.some(({ document }) => document.name === title),
      title,
    )
  console.log('v1 装配升级，跨窗口冲突与 IndexedDB 主事务中断后的有效存档、两份副本保全通过')

  const remote = await browser.newContext({ viewport: { width: 1480, height: 980 } })
  const first = await tab(remote)
  const api = (page, endpoint, body) =>
    page.evaluate(
      async ({ endpoint, body }) => {
        const response = await fetch(
          '/api/cloud' + endpoint,
          body === undefined
            ? undefined
            : {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-Solid-Client': 'workspace' },
                body: JSON.stringify(body),
              },
        )
        return { status: response.status, data: await response.json() }
      },
      { endpoint, body },
    )
  assert.equal(
    (await api(first, '/register', { username: 'recovery-check', password: 'isolated-recovery-password' }))
      .status,
    201,
  )
  const created = await api(first, '/projects', {
    part: { ...legacy, schemaVersion: 2 },
    requestId: crypto.randomUUID(),
  })
  assert.equal(created.status, 201)
  const project = created.data.project.id
  const endpoint = '/projects/' + project
  const route = '#project=' + project + '&revision=' + created.data.revision.id
  await first.goto(url + route)
  await ready(first)
  const second = await tab(remote, route)
  second.on('dialog', (dialog) => dialog.accept())
  await ready(second)
  await changeHeight(first, 31)
  await second.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (value, key) {
      if (typeof key === 'string' && key.startsWith('solid.cloud.draft/')) {
        this.transaction.abort()
        return
      }
      return put.call(this, value, key)
    }
  })
  await changeHeight(second, 35)
  await second.waitForFunction(() =>
    Object.keys(localStorage).some((key) => key.startsWith('solid.cloud.draft/')),
  )
  const openCloud = (page) => page.getByTitle('打开在线工程库', { exact: true }).click()
  await openCloud(first)
  await click(dialog(first, '在线工程库'), '保存云端修订')
  await dialog(first, '在线工程库').getByText('云端修订已保存').waitFor()

  const requestPath = '**/api/cloud' + endpoint + '/revisions'
  let lost
  await second.route(requestPath, async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    lost = route.request().postDataJSON().requestId
    const stored = await route.fetch()
    assert.equal(stored.status(), 409)
    await route.abort('failed')
  })
  await openCloud(second)
  await click(dialog(second, '在线工程库'), '保存云端修订')
  await dialog(second, '在线工程库')
    .getByText(/待提交修订已保存在本机/)
    .waitFor()
  assert.ok(lost)
  const head = await api(first, endpoint + '/revisions/head')
  assert.equal(head.data.part.features[0].p.h, 31)
  const offline = '**/api/cloud' + endpoint + '/revisions/**'
  await second.route(offline, (route) => route.abort('failed'))
  await second.reload()
  const lostDoc = await exported(second, second, '下载待提交工程 · 旧版恢复样件')
  assert.equal(lostDoc.features[0].p.h, 35)
  await second.unroute(offline)
  await second.unroute(requestPath)
  await second.reload()
  await ready(second)
  await openCloud(second)
  const lib = dialog(second, '在线工程库')
  const retried = second.waitForRequest(
    (req) => req.url().endsWith(endpoint + '/revisions') && req.method() === 'POST',
  )
  await click(lib, '重试提交')
  assert.equal((await retried).postDataJSON().requestId, lost)
  await lib.getByText(/重试完成，修改已保留为冲突副本/).waitFor()
  const list = (await api(first, endpoint)).data.revisions
  assert.equal(list.length, 3)
  assert.equal(list.filter((r) => r.kind === 'conflict').length, 1)
  const copy = (await api(first, endpoint + '/revisions/' + list.find((r) => r.kind === 'conflict').id)).data
  assert.equal(copy.part.features[0].p.h, 35)
  assert.equal((await api(first, endpoint + '/revisions/head')).data.part.features[0].p.h, 31)
  console.log('云端多窗口冲突、响应丢失后离线导出、刷新后同编号重试和服务器幂等通过')
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  if (server.exitCode === null) {
    server.kill()
    await once(server, 'exit')
  }
  await rm(dir, { recursive: true, force: true })
}
