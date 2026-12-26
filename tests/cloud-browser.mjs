import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { chromium } from 'playwright-core'

const directory = await mkdtemp(join(tmpdir(), 'solid-cloud-browser-'))
const processHandle = spawn(process.execPath, ['server/start.mjs'], {
  env: { ...process.env, SOLID_CLOUD_DB: join(directory, 'workspace.sqlite'), PORT: '0', HOST: '127.0.0.1' },
  stdio: ['ignore', 'pipe', 'inherit'],
})
let browser
const errors = []
try {
  const url = await new Promise((resolve, reject) => {
    processHandle.once('error', reject)
    processHandle.once('exit', (code) => reject(Error('工程服务退出 ' + code)))
    let output = ''
    processHandle.stdout.on('data', (chunk) => {
      output += chunk
      const match = output.match(/http:\/\/127\.0\.0\.1:\d+/)
      if (match) resolve(match[0])
    })
  })
  browser = await chromium.launch({ channel: 'chrome' })
  const viewport = { width: 1440, height: 900 }
  async function device() {
    const context = await browser.newContext({ viewport })
    const page = await context.newPage()
    page.setDefaultTimeout(12000)
    page.on('pageerror', (e) => {
      errors.push(e.message)
      console.error(e.message)
    })
    return page
  }

  const a = await device()
  const b = await device()
  const guest = await device()
  const read = (page, text) => page.getByText(text, { exact: true }).first()
  const click = (page, text) => read(page, text).click()
  const cloud = (page) => page.locator('.cloud-library')
  const cloudButton = (page, name) => cloud(page).getByRole('button', { name, exact: true })
  const openCloud = (page) => page.getByTitle('打开在线工程库', { exact: true }).click()
  const ready = (page) => page.locator('footer').filter({ hasText: '就绪' }).waitFor()
  const name = '柱形沉孔电器盒'
  const localPart = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('solid.v2')))
  const form = (page) => page.locator('.cloud-login')
  async function account(page, user) {
    await openCloud(page)
    await form(page).getByRole('button', { name: '注册账号', exact: true }).click()
    await form(page).getByLabel('账号').fill(user)
    await form(page).getByLabel('密码').fill('temporary-cloud-test-password')
    await form(page).getByRole('button', { name: '注册并登录' }).click()
    await page.locator('.cloud-account').getByText(user, { exact: true }).waitFor()
  }
  async function edit(page, diameter) {
    await ready(page)
    await page.locator('.tree').getByText('四角沉孔柱', { exact: true }).dblclick()
    await page
      .locator('.editor label')
      .filter({ hasText: '沉孔直径' })
      .locator('input[type=number]')
      .fill(String(diameter))
    await page.locator('.editor .primary').click()
    await ready(page)
  }
  async function verifyDiameter(page, diameter) {
    await ready(page)
    await page.locator('.tree').getByText('四角沉孔柱', { exact: true }).dblclick()
    const input = page.locator('.editor label').filter({ hasText: '沉孔直径' }).locator('input[type=number]')
    assert.equal(Number(await input.inputValue()), diameter)
    await page.keyboard.press('Escape')
  }
  const closeLibrary = (page) =>
    page
      .getByRole('dialog', { name: '在线工程库', exact: true })
      .getByRole('button', { name: '关闭', exact: true })
      .click()

  await Promise.all([a.goto(url), b.goto(url)])
  await Promise.all([ready(a), ready(b)])
  await account(b, 'device-b')
  await click(a, '文件')
  await click(a, name + '示例')
  await click(a, '确定')
  await ready(a)
  await a.locator('.tree').getByText(name, { exact: true }).waitFor()
  await a.waitForFunction((title) => JSON.parse(localStorage.getItem('solid.v2')).name === title, name)
  await account(a, 'device-a')
  await cloudButton(a, '上传本机工程').click()
  await cloudButton(a, '成员与分享').click()
  await cloud(a).getByLabel('成员账号').fill('device-b')
  await cloudButton(a, '设置权限').click()
  await cloud(a).locator('.cloud-rows').getByText('device-b', { exact: true }).waitFor()
  await cloudButton(a, '分享最新修订').click()
  const share = await cloud(a).getByLabel('只读分享链接').inputValue()
  assert.ok(share.includes('#share='))
  await guest.goto(share)
  await guest.getByRole('heading', { name, exact: true }).waitFor()
  await guest
    .locator('.cloud-reader-tools')
    .getByText(/WebGPU|WebGL 2/)
    .waitFor()
  assert.equal(await guest.getByText('保存云端修订', { exact: true }).count(), 0)
  await cloudButton(a, '打开最新修订').click()
  await cloud(b).getByRole('button', { name: '刷新工程' }).click()
  await cloud(b).locator('.cloud-projects button').filter({ hasText: name }).click()
  await cloudButton(b, '打开最新修订').click()
  await verifyDiameter(b, 11)
  const beforeB = await localPart(b)
  assert.notEqual(beforeB.name, name)
  await edit(a, 12)
  await edit(b, 10)
  await openCloud(a)
  await cloud(a).getByLabel('修订说明').fill('设备 A 把沉孔改为 12')
  await cloudButton(a, '保存云端修订').click()
  await cloud(a).getByText('云端修订已保存').waitFor()
  await openCloud(b)
  await cloud(b).getByLabel('修订说明').fill('设备 B 把沉孔改为 10')
  await cloudButton(b, '保存云端修订').click()
  await cloud(b).getByText('冲突副本已保留 · 修订 3').waitFor()
  await cloud(b)
    .locator('.cloud-rows li')
    .filter({ hasText: '设备 B 把沉孔改为 10' })
    .getByRole('button', { name: '打开', exact: true })
    .click()
  await verifyDiameter(b, 10)
  assert.deepEqual(await localPart(b), beforeB)

  await cloud(a).getByRole('button', { name: '刷新工程' }).click()
  const original = cloud(a).locator('.cloud-rows li').filter({ hasText: '修订 1 · 首次上传' })
  await original.getByRole('button', { name: '与最新比较' }).click()
  await cloud(a)
    .locator('.cloud-comparison')
    .getByText(/11 → 12/)
    .waitFor()
  await original.getByRole('button', { name: '恢复此修订' }).click()
  await verifyDiameter(a, 11)
  await openCloud(a)
  await cloud(a).locator('.cloud-rows').getByText('修订 4 · 恢复历史修订').waitFor()
  await cloudButton(a, '成员与分享').click()
  await cloudButton(a, '撤销链接').click()
  await cloudButton(a, '撤销链接').waitFor({ state: 'detached' })
  await guest.reload()
  await guest.getByRole('alert').getByText('链接已撤销或不存在', { exact: true }).waitFor()
  await cloudButton(a, '返回本机工程').click()
  await verifyDiameter(a, 11)
  assert.equal((await localPart(a)).features.find((f) => f.kind === 'mountPost').p.head, 11)
  await openCloud(a)
  await closeLibrary(a)
  assert.deepEqual(errors, [])
  console.log('隔离设备的注册、工程上传、打开、冲突副本、修订对比恢复、只读分享、撤销和本机原件保护通过')
} finally {
  await browser?.close()
  if (processHandle.exitCode === null && processHandle.signalCode === null) {
    processHandle.kill()
    await once(processHandle, 'exit')
  }
  await rm(directory, { recursive: true, force: true })
}
