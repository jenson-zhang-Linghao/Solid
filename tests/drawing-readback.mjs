import { spawn } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'

const [mode = 'all', target = 'artifacts/drawing-readback', ...extra] = process.argv.slice(2)
if (!['all', 'verify'].includes(mode) || extra.length)
  throw Error('用法 npm run test:drawing-readback -- [all|verify] [目录]')
const directory = resolve(target)
const pdf = join(directory, 'drawing-v0.91.pdf')
const report = join(directory, 'readback.json')
await mkdir(directory, { recursive: true })

function run(command, args) {
  return new Promise((done, fail) => {
    const child = spawn(command, args, { stdio: 'inherit' })
    child.on('error', fail)
    child.on('close', (code, signal) =>
      code === 0 ? done() : fail(Error(command + ' · ' + (signal ?? code))),
    )
  })
}
if (mode === 'all') await run(process.execPath, ['tests/drawing-dimensions-browser.mjs', pdf])
await run(process.env.SOLID_PDF_PYTHON ?? 'python3', ['tests/drawing-readback.py', pdf, report])
console.log('独立 PDF 验收报告 ' + report)
