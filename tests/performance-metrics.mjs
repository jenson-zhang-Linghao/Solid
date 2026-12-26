import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { platform } from 'node:os'
import { promisify } from 'node:util'

const exec = promisify(execFile)
export const rounded = (n) => +n.toFixed(3)
export function score(times) {
  const sorted = times.slice().sort((a, b) => a - b)
  assert.ok(sorted.length && sorted.every(Number.isFinite))
  return {
    medianMs: rounded(
      (sorted[Math.floor((times.length - 1) / 2)] + sorted[Math.floor(times.length / 2)]) / 2,
    ),
    p95Ms: rounded(sorted[Math.ceil(times.length * 0.95) - 1]),
  }
}

export async function measureMemory(browser, work) {
  const cdp = await browser.newBrowserCDPSession()
  let peak = 0
  let samples = 0
  let last
  async function sample() {
    const { processInfo } = await cdp.send('SystemInfo.getProcessInfo')
    const ids = processInfo.filter((p) => ['renderer', 'GPU'].includes(p.type)).map((p) => p.id)
    if (!ids.length) return
    const command =
      platform() === 'win32'
        ? [
            'powershell.exe',
            [
              '-NoProfile',
              '-NonInteractive',
              '-Command',
              'Get-Process -Id ' +
                ids.join(',') +
                ' -ErrorAction SilentlyContinue | ForEach-Object { $_.WorkingSet64 }',
            ],
          ]
        : ['ps', ['-p', ids.join(','), '-o', 'rss=']]
    const { stdout } = await exec(...command)
    const total = stdout
      .trim()
      .split(/\s+/)
      .reduce((sum, entry) => sum + Number(entry), 0)
    peak = Math.max(peak, total / (platform() === 'win32' ? 1024 ** 2 : 1024))
    if (total > 0) samples++
  }
  let interval
  try {
    await sample()
    interval = setInterval(() => {
      last ??= sample()
        .catch(() => {})
        .finally(() => {
          last = undefined
        })
    }, 250)
    const result = await work()
    clearInterval(interval)
    await last
    await sample()
    assert.ok(samples > 0)
    return { ...result, peakMiB: rounded(peak), memorySamples: samples }
  } finally {
    clearInterval(interval)
    await last
    await cdp.detach()
  }
}

export async function orbit(page, viewport, duration, button = 'left') {
  await page.bringToFront()
  const box = await viewport.boundingBox()
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down({ button })
  try {
    const fps = await viewport.evaluate(
      (el, { x, y, duration, button }) =>
        new Promise((done, fail) => {
          let frames = 0
          const start = performance.now()
          const timeout = setTimeout(
            () => fail(Error('视口没有持续刷新 · ' + frames + ' 帧')),
            (duration + 8) * 1000,
          )
          function frame(now) {
            const elapsed = (now - start) / 1000
            if (elapsed >= duration) {
              clearTimeout(timeout)
              return done(frames / elapsed)
            }
            el.dispatchEvent(
              new PointerEvent('pointermove', {
                bubbles: true,
                buttons: button === 'middle' ? 4 : 1,
                clientX: x + Math.cos(frames / 12) * 80,
                clientY: y + Math.sin(frames / 12) * 50,
              }),
            )
            frames++
            requestAnimationFrame(frame)
          }
          requestAnimationFrame(frame)
        }),
      { x, y, duration, button },
    )
    assert.ok(fps > 0)
    return rounded(fps)
  } finally {
    await page.mouse.up({ button })
  }
}
