import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { nativeType, readNativeDocument } from '../src/nativeSolidWorks.ts'

if (process.platform !== 'win32') {
  console.error('此验收需要 Windows、本机安装的 SolidWorks 及可用的桌面许可证。')
  process.exit(1)
}
const inputs = process.argv.slice(2).map((path) => resolve(path))
assert.deepEqual(
  inputs.map(nativeType),
  ['sldprt', 'sldasm', 'slddrw'],
  '依次提供实体零件、含子装配的装配体、含至少两张图纸的工程图，并把引用放在各主文件的同级或子目录。',
)
const powershell = join(
  process.env.SystemRoot || 'C:\\Windows',
  'System32',
  'WindowsPowerShell',
  'v1.0',
  'powershell.exe',
)
const adapter = fileURLToPath(new URL('../tools/solidworks/Import-SolidWorks.ps1', import.meta.url))
const run = promisify(execFile)
const directory = await mkdtemp(join(tmpdir(), 'solid-native-windows-check-'))
try {
  for (const [index, input] of inputs.entries()) {
    const output = join(directory, index + '.solidworks.json')
    await run(
      powershell,
      [
        '-NoProfile',
        '-NonInteractive',
        '-STA',
        '-File',
        adapter,
        '-InputDocument',
        input,
        '-OutputPackage',
        output,
      ],
      { timeout: 175000, maxBuffer: 160000 },
    )
    const document = readNativeDocument(JSON.parse(await readFile(output, 'utf8')))
    assert.equal(document.source.file, basename(input))
    if (document.type === 'sldprt') assert.ok(document.step && document.source.configuration)
    if (document.type === 'sldasm') {
      assert.ok(document.step && document.components.some((node) => node.kind === 'assembly'))
      assert.ok(document.components.some((node) => node.parent && node.transform))
      assert.ok(!document.components.some((node) => node.state === 'missing'))
      const excluded = new Set()
      const bound = new Set(document.definitions?.flatMap((definition) => definition.instances))
      for (const node of document.components) {
        if (node.state === 'suppressed' || excluded.has(node.parent)) excluded.add(node.id)
        else {
          assert.ok(node.transform, '缺少根装配位姿 · ' + node.name)
          if (node.kind === 'part') assert.ok(bound.has(node.id), '缺少组件级 STEP · ' + node.name)
        }
      }
    }
    if (document.type === 'slddrw') {
      assert.ok(document.sheets.length >= 2 && document.sheets.every((sheet) => sheet.views.length))
    }
    console.log('已用 SolidWorks 原生接口读取', document.source.file)
  }
} catch (error) {
  console.error(error.stdout || error.stderr || error.message)
  process.exitCode = 1
} finally {
  await rm(directory, { recursive: true, force: true })
}
