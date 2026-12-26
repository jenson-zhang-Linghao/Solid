import { chromium } from 'playwright-core'
import { fileURLToPath } from 'node:url'
import { stat } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
const exec = promisify(execFile)

const browser = await chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage()
  const path = {
    '/occt.mjs': fileURLToPath(import.meta.resolve('replicad-opencascadejs')),
    '/occt.wasm': fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm')),
    '/worker.mjs': fileURLToPath(new URL('./occt.worker.mjs', import.meta.url)),
  }
  // Serve only local bytecode and scripts. No change to the app's production bundle.
  await page.context().route('**/*', async (route) => {
    const file = new URL(route.request().url()).pathname
    if (file === '/') return route.fulfill({ body: '<!doctype html>', contentType: 'text/html' })
    if (!path[file]) return route.abort()
    return route.fulfill({
      path: path[file],
      contentType: file.endsWith('.wasm') ? 'application/wasm' : 'text/javascript',
    })
  })
  await page.goto('http://localhost/')
  // Sample only renderer processes belonging to this isolated Chrome instance.
  const stats = []
  let timer
  if (process.env.SOLID_RSS === '1' && ['darwin', 'linux'].includes(process.platform)) {
    const session = await browser.newBrowserCDPSession()
    const { processInfo } = await session.send('SystemInfo.getProcessInfo')
    const ids = processInfo.filter((p) => p.type === 'renderer').map((p) => p.id)
    if (ids.length) {
      const sample = async () => {
        const { stdout } = await exec('ps', ['-p', ids.join(','), '-o', 'rss='])
        stats.push(
          stdout
            .trim()
            .split(/\s+/)
            .reduce((sum, n) => sum + Number(n), 0) / 1024,
        )
      }
      await sample()
      timer = setInterval(() => sample().catch(() => {}), 20)
    }
    await session.detach()
  }
  const result = await page
    .evaluate(
      () =>
        new Promise((resolve, reject) => {
          const worker = new Worker('/worker.mjs', { type: 'module' })
          const timer = setTimeout(() => {
            worker.terminate()
            reject(Error('Worker timeout'))
          }, 30000)
          worker.onmessage = (e) => {
            clearTimeout(timer)
            worker.terminate()
            resolve(e.data)
          }
          worker.onerror = (e) => {
            clearTimeout(timer)
            worker.terminate()
            reject(Error(e.message))
          }
        }),
    )
    .finally(() => clearInterval(timer))
  if (stats.length)
    console.log({ rendererBaselineMiB: stats[0], peakSampleMiB: Math.max(...stats), samples: stats.length })
  console.log({ chrome: browser.version(), wasmBytes: (await stat(path['/occt.wasm'])).size, ...result })
  if (result.error) throw Error(result.error)
  assert.ok(Math.abs(result.cutVolume - (32000 - 160 * Math.PI)) < 1e-6)
  assert.ok(result.finalVolume < result.cutVolume && result.finalVolume > 0)
  assert.ok(result.triangles > 0 && result.stepBytes > 1000)
  assert.ok(Math.abs(result.finalVolume - result.reopenedVolume) < 1e-6)
} finally {
  await browser.close()
}
