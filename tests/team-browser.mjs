import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { chromium } from 'playwright-core'

const directory = await mkdtemp(join(tmpdir(), 'solid-team-browser-'))
const server = spawn(process.execPath, ['server/start.mjs'], {
  env: { ...process.env, SOLID_CLOUD_DB: join(directory, 'workspace.sqlite'), PORT: '0', HOST: '127.0.0.1' },
  stdio: ['ignore', 'pipe', 'inherit'],
})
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
  async function device() {
    const context = await browser.newContext({ viewport: { width: 1480, height: 980 } })
    const page = await context.newPage()
    page.setDefaultTimeout(23000)
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(url)
    await page.locator('footer').filter({ hasText: '就绪' }).waitFor()
    return page
  }
  const [a, b, r] = await Promise.all([device(), device(), device()])
  const app = (p) => p.locator('.assembly-app')
  const library = (p) => p.getByRole('dialog', { name: '在线工程库', exact: true })
  const live = (p) => p.getByRole('dialog', { name: '实时参数协作', exact: true })
  const button = (root, name) => root.getByRole('button', { name, exact: true }).first()
  const click = (root, name) => button(root, name).click()
  const read = (root, text) => root.getByText(text, { exact: true }).first()
  async function account(p, username) {
    await p.getByTitle('打开在线工程库', { exact: true }).click()
    const modal = library(p)
    await click(modal, '注册账号')
    await modal.getByLabel('账号').fill(username)
    await modal.getByLabel('密码').fill('isolated-stage-14-password')
    await click(modal, '注册并登录')
    await read(modal, username).waitFor()
    await click(modal, '关闭')
  }
  async function api(p, path, body, expected = 200) {
    const result = await p.evaluate(
      async ({ path, body }) => {
        const res = await fetch(
          '/api/cloud' + path,
          body === undefined
            ? undefined
            : {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-Solid-Client': 'workspace' },
                body: JSON.stringify(body),
              },
        )
        return { status: res.status, data: await res.json() }
      },
      { path, body },
    )
    assert.equal(result.status, expected, JSON.stringify(result.data).slice(0, 300))
    return result.data
  }
  const path = (id) => '/projects/' + id
  const revision = (id, rev = 'head') => path(id) + '/revisions/' + rev
  const hash = (id, rev = '') => '#project=' + id + (rev ? '&revision=' + rev : '')
  const file = (name, model) => ({
    name,
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(model)),
  })
  async function exported(p) {
    const [download] = await Promise.all([p.waitForEvent('download'), click(app(p), '导出装配')])
    return JSON.parse(await readFile(await download.path(), 'utf8'))
  }
  const props = (p) => app(p).getByRole('complementary', { name: '实例属性' })
  async function place(p, group, x) {
    await click(app(p), '选择子装配 ' + group)
    await props(p).getByLabel('位置 X').fill(String(x))
    await click(props(p), '应用位置')
  }
  await account(a, 'team-owner')
  await account(b, 'team-editor')
  await account(r, 'team-reader')

  await click(a, '文件')
  await click(a, '装配工作台')
  await click(app(a), '支座与轴套示例')
  await read(app(a), '已保存到本机').waitFor()
  const group = { ...(await exported(a)), name: '定位组' }
  await click(app(a), '新建')
  await app(a).getByLabel('打开子装配文件').setInputFiles(file('group.solid-assembly.json', group))
  await click(app(a), '选择子装配 定位组')
  await app(a).getByLabel('打开子装配文件').setInputFiles(file('group.solid-assembly.json', group))
  await app(a).getByRole('button', { name: '选择子装配 定位组', exact: true }).nth(1).waitFor()
  await props(a).getByLabel('子装配名称').fill('二级定位组')
  await props(a).getByLabel('子装配名称').press('Enter')
  await place(a, '二级定位组', 130)
  await read(app(a), '已保存到本机').waitFor()
  const localAssembly = await exported(a)
  const name = app(a).getByLabel('装配名称', { exact: true })
  await name.fill('团队装配验收')
  await name.press('Enter')
  await click(app(a), '在线工程库')
  await click(library(a), '上传本机工程')
  await read(library(a), '已上传一份独立的云端工程').waitFor()
  const list = await api(a, '/projects')
  const assemblyProject = list.projects.find((p) => p.documentKind === 'assembly')
  const assemblyPath = path(assemblyProject.id)
  await click(library(a), '成员与分享')
  for (const [user, role] of [
    ['team-editor', 'editor'],
    ['team-reader', 'viewer'],
  ]) {
    await library(a).getByLabel('成员账号').fill(user)
    await library(a).getByLabel('成员权限').selectOption(role)
    await click(library(a), '设置权限')
    await read(library(a), user).waitFor()
  }
  await click(library(a), '分享最新修订')
  const guestLink = await library(a).getByLabel('只读分享链接').inputValue()
  await click(library(a), '打开最新修订')
  await read(app(a), '云端修订 1').waitFor()
  const expected = await exported(a)
  assert.deepEqual(expected.groups, localAssembly.groups)
  assert.deepEqual(expected.revisions, localAssembly.revisions)
  await b.goto(url + hash(assemblyProject.id))
  await read(app(b), '云端修订 1').waitFor()
  assert.deepEqual(await exported(b), expected)
  await place(b, '二级定位组', 170)
  await click(app(b), '保存云端修订')
  await click(library(b), '保存云端修订')
  await read(library(b), '云端修订已保存').waitFor()
  const assemblyLatest = await api(a, revision(assemblyProject.id))
  assert.equal(assemblyLatest.assembly.groups[1].position[0], 170)
  assert.equal(
    (await api(a, revision(assemblyProject.id, assemblyProject.head))).assembly.groups[1].position[0],
    130,
  )
  await r.goto(url + hash(assemblyProject.id))
  await read(app(r), '只读修订 2').waitFor()
  assert.equal(await button(app(r), '插入零件').isDisabled(), true)
  assert.equal(await app(r).getByLabel('装配名称', { exact: true }).isDisabled(), true)
  await click(app(r), '选择子装配 二级定位组')
  assert.equal(await props(r).getByLabel('位置 X').isDisabled(), true)
  await api(
    r,
    assemblyPath + '/revisions',
    { assembly: expected, base: assemblyLatest.revision.id, requestId: crypto.randomUUID() },
    403,
  )
  const guest = await device()
  await guest.goto(guestLink)
  await read(app(guest), '只读修订 1').waitFor()
  assert.equal((await exported(guest)).groups[1].position[0], 130)
  assert.equal(await button(app(guest), '在线工程库').count(), 0)
  await guest.context().close()
  console.log('跨设备复用嵌套装配快照、历史位姿、锁定零件引用、成员权限和定版分享通过')

  const part = {
    schemaVersion: 2,
    unit: 'mm',
    name: '协作试验件',
    material: 0,
    features: [
      { id: 1, kind: 'box', name: '共享基座', p: { plane: 1, x: 0, y: 0, offset: 0, w: 42, d: 28, h: 30 } },
    ],
  }
  const change = (p, sizes) => ({
    ...p,
    features: [{ ...p.features[0], p: { ...p.features[0].p, ...sizes } }],
  })
  const original = await api(a, '/projects', { part, requestId: crypto.randomUUID() }, 201)
  const id = original.project.id,
    first = original.revision.id
  await api(a, path(id) + '/members', { username: 'team-editor', role: 'editor' })
  await api(a, path(id) + '/members', { username: 'team-reader', role: 'viewer' })
  await api(
    a,
    path(id) + '/revisions',
    { part: change(part, { w: 50 }), base: first, requestId: crypto.randomUUID() },
    201,
  )
  await api(
    b,
    path(id) + '/revisions',
    {
      part: change(part, { w: 48, d: 35 }),
      base: first,
      requestId: crypto.randomUUID(),
      label: '第二方工作副本',
    },
    409,
  )
  async function openPart(p) {
    await p.goto(url + hash(id))
    await p.getByTitle('实时参数协作', { exact: true }).waitFor()
  }
  await openPart(a)
  await a.getByTitle('打开在线工程库', { exact: true }).click()
  const modal = library(a)
  await click(modal.locator('.cloud-rows li').filter({ hasText: '第二方工作副本' }), '预览合并')
  const merge = modal.getByLabel('合并预览')
  assert.equal(await button(merge, '提交合并修订').isDisabled(), true)
  await click(merge, '保留最新 · 50')
  await click(merge, '提交合并修订')
  await modal.waitFor({ state: 'hidden' })
  let latest = await api(a, revision(id))
  assert.equal(latest.part.features[0].p.w, 50)
  assert.equal(latest.part.features[0].p.d, 35)

  await a.locator('.tree').getByText('共享基座', { exact: true }).dblclick()
  await a.locator('.editor label').filter({ hasText: '宽度' }).locator('input[type=number]').fill('52')
  await a.locator('.editor .primary').click()
  await read(a, '工作副本已保存在本机').waitFor()
  a.once('dialog', (dialog) => dialog.accept())
  await a.reload()
  await a.getByTitle('打开在线工程库', { exact: true }).click()
  await click(library(a), '恢复本机修改')
  await a.locator('.tree').getByText('共享基座', { exact: true }).dblclick()
  assert.equal(
    await a.locator('.editor label').filter({ hasText: '宽度' }).locator('input[type=number]').inputValue(),
    '52',
  )
  await a.keyboard.press('Escape')
  await a.getByTitle('打开在线工程库', { exact: true }).click()
  await click(library(a), '保存云端修订')
  await read(library(a), '云端修订已保存').waitFor()
  await click(library(a), '关闭')
  console.log('独立尺寸合并、同尺寸显式取舍、提交新修订与本机工作副本刷新恢复通过')

  await openPart(b)
  await Promise.all([
    a.getByTitle('实时参数协作', { exact: true }).click(),
    b.getByTitle('实时参数协作', { exact: true }).click(),
  ])
  async function set(p, key, num) {
    const panel = live(p)
    await panel.getByLabel('协作特征').selectOption('1')
    await panel.getByLabel('协作参数').selectOption(key)
    await panel.getByLabel('新数值').fill(String(num))
    await click(panel, '提交参数修改')
  }
  const pending = (p, n) =>
    live(p)
      .getByText(new RegExp('待提交 ' + n + ' 项'))
      .first()
      .waitFor()
  const value = (p, n) => read(live(p), '当前值 ' + n).waitFor()
  await live(a)
    .getByRole('list', { name: '在线成员' })
    .getByText(/team-editor/)
    .waitFor()
  // Drop a response after the server commits. The retry must acknowledge the same revision.
  let dropped = false
  await a.route('**/api/cloud/projects/*/parameters', async (route) => {
    if (dropped) return route.continue()
    dropped = true
    const response = await route.fetch()
    assert.equal(response.status(), 201)
    await route.abort()
  })
  const beforeLive = (await api(a, path(id))).revisions.length
  await set(a, 'w', 54)
  await value(a, 54)
  await pending(a, 0)
  assert.equal(dropped, true)
  assert.equal((await api(a, path(id))).revisions.length, beforeLive + 1)
  await live(b).getByLabel('协作参数').selectOption('w')
  await value(b, 54)

  await b.context().setOffline(true)
  await set(b, 'd', 38)
  await pending(b, 1)
  await set(b, 'h', 33)
  await pending(b, 2)
  await click(live(b), '关闭')
  await b.getByTitle('实时参数协作', { exact: true }).click()
  await pending(b, 2)
  await set(a, 'w', 55)
  await value(a, 55)
  await pending(a, 0)
  await b.context().setOffline(false)
  await pending(b, 0)
  latest = await api(a, revision(id))
  assert.deepEqual(latest.part.features[0].p, { ...part.features[0].p, w: 55, d: 38, h: 33 })
  const history = await api(a, path(id))
  assert.match(history.revisions[0].label, / · h/)
  assert.match(history.revisions[1].label, / · d/)
  await click(live(a), '撤销我的上次修改')
  await value(a, 54)
  await pending(a, 0)
  latest = await api(a, revision(id))
  assert.deepEqual(latest.part.features[0].p, { ...part.features[0].p, w: 54, d: 38, h: 33 })

  await b.context().setOffline(true)
  await set(b, 'w', 57)
  await pending(b, 1)
  await set(a, 'w', 56)
  await value(a, 56)
  await b.context().setOffline(false)
  await live(b)
    .getByText(/修改已保留为冲突副本/)
    .waitFor()
  assert.equal((await api(a, revision(id))).part.features[0].p.w, 56)
  const conflict = (await api(a, path(id))).revisions.find(
    (entry) => entry.kind === 'conflict' && entry.author === 'team-editor',
  )
  assert.equal((await api(a, revision(id, conflict.id))).part.features[0].p.w, 57)
  await click(live(b), '打开修订历史')
  const conflictRow = library(b)
    .locator('.cloud-rows li')
    .filter({ hasText: '修订 ' + conflict.seq + ' · 实时参数修改' })
  await click(conflictRow, '预览合并')
  await click(library(b).getByLabel('合并预览'), '保留工作副本 · 57')
  await click(library(b).getByLabel('合并预览'), '提交合并修订')
  await library(b).waitFor({ state: 'hidden' })
  await b.getByTitle('实时参数协作', { exact: true }).click()
  await click(live(b), '核对最新修订后恢复队列')
  await read(live(b), '已恢复待提交队列').waitFor()
  assert.equal((await api(a, revision(id))).part.features[0].p.w, 57)

  await b.context().setOffline(true)
  await set(b, 'h', 36)
  await pending(b, 1)
  await api(a, path(id) + '/members', { username: 'team-editor', role: 'viewer' })
  await b.context().setOffline(false)
  await live(b)
    .getByText(/编辑权限已变更/)
    .waitFor()
  assert.equal(await button(live(b), '提交参数修改').isDisabled(), true)
  latest = await api(a, revision(id))
  assert.equal(latest.part.features[0].p.h, 33)
  await pending(b, 1)
  const [unsent] = await Promise.all([
    b.waitForEvent('download'),
    click(live(b), '下载待提交操作'),
  ])
  const [operation] = JSON.parse(await readFile(await unsent.path(), 'utf8'))
  assert.equal(operation.before, 33)
  assert.equal(operation.operation.value, 36)
  assert.deepEqual(errors, [])
  console.log('在线成员与尺寸同步、提交幂等、离线顺序重放、冲突合并和撤权后导出未提交队列通过')
} finally {
  await browser?.close()
  if (server.exitCode === null && server.signalCode === null) {
    server.kill()
    await once(server, 'exit')
  }
  await rm(directory, { recursive: true, force: true })
}
