import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { arch, cpus, platform, release } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import { parseArgs } from 'node:util'
import pkg from '../package.json' with { type: 'json' }

const cli = process.env.npm_execpath
if (!cli) throw Error('请通过 npm run test:release 运行')
const {
  values: { full },
  positionals,
} = parseArgs({
  options: { full: { type: 'boolean' } },
  allowPositionals: true,
})
const [
  output = full
    ? `artifacts/release-candidates/${pkg.version}/release.json`
    : 'artifacts/release-baseline.json',
  ...extra
] = positionals
if (extra.length) throw Error('用法 npm run test:release -- [--full] [报告路径]')
const verifyExchange = full || process.env.SOLID_VERIFY_EXCHANGE === '1'
const verifyDrawing = full || process.env.SOLID_VERIFY_DRAWING === '1'
const verifyLaunch = full || process.env.SOLID_VERIFY_LAUNCH === '1'
const verifySheet = full || process.env.SOLID_VERIFY_SHEET === '1'
const evidenceDirectory = join(dirname(resolve(output)), 'evidence')
const exchangeDirectory = full ? join(evidenceDirectory, 'exchange') : 'artifacts/exchange-readback'
const drawingDirectory = full ? join(evidenceDirectory, 'drawing') : 'artifacts/drawing-readback'
const sheetDirectory = full ? join(evidenceDirectory, 'sheet') : 'artifacts/sheet-cut-readback'
const reworkDirectory = full
  ? join(evidenceDirectory, 'machining')
  : (process.env.SOLID_REWORK_DIR ?? 'artifacts/launch-engineering')
const supplemental = [
  'occt',
  'browser',
  'sketch',
  'surface',
  'machining',
  'import',
  'relations',
  'plane',
  'sweep',
  'loft',
  'multiloft',
  'loftcut',
  'sweepcut',
  'shell',
  'shellends',
  'draft',
  'draftshell',
  'rib',
  'ribpattern',
  'radial',
  'post',
  'hub',
  'studio',
  'recess',
  'cloud-browser',
  'parametric',
  'step-exchange',
  'assembly',
  'mesh',
  'native-browser',
]
const rows = [
  ['build', ['run', 'build']],
  ['units', ['test', '--', '--maxWorkers=3', '--testTimeout=20000', '--reporter=dot']],
  ['storage', ['run', 'test:recovery']],
  ['workspace-recovery', ['run', 'test:workspace-recovery']],
  ['cloud-revisions', ['run', 'test:cloud']],
  ['production-deployment', ['run', 'test:deployment']],
  ['browser-rebuild', ['run', 'test:stability']],
  ['face-edge-repair', ['run', 'test:references']],
  ['rotary-reference-repair', ['run', 'test:rotary-references']],
  ['legacy-reference-repair', ['run', 'test:repair']],
  ['step-machining', ['run', 'test:step-rework']],
  ['step-multibody', ['run', 'test:solid-exchange']],
  ['exchange-fixtures', ['run', 'test:exchange-fixtures', '--', exchangeDirectory]],
  ...(verifyExchange
    ? [['exchange-independent', ['run', 'test:exchange-readback', '--', 'verify', exchangeDirectory]]]
    : []),
  ['drawing-references', ['run', 'test:drawing']],
  [
    'drawing-dimensions',
    verifyDrawing
      ? ['run', 'test:drawing-readback', '--', 'all', drawingDirectory]
      : ['run', 'test:drawing-dimensions'],
  ],
  ['assembly-hierarchy', ['run', 'test:assembly-hierarchy']],
  ['assembly-mates', ['run', 'test:assembly-mates']],
  ['team-collaboration', ['run', 'test:team']],
  ['advanced-modeling', ['run', 'test:advanced']],
  ['manufacturing-legacy', ['run', 'test:manufacturing']],
  ['manufacturing-candidate', ['run', 'test:candidate']],
  ['manufacturing-sheet-cuts', ['run', 'test:sheet-cuts', '--', sheetDirectory]],
  ['launch-engineering', ['run', 'test:launch-engineering', '--', reworkDirectory]],
  ['webgpu-webgl2', ['run', 'test:appearance']],
  ['browser-release-matrix', ['run', 'test:matrix']],
  ['native-bridge-contract', ['run', 'test:native']],
  ...(full ? supplemental.map((name) => [name, ['run', 'test:' + name]]) : []),
]
const report = {
  version: pkg.version,
  mode: full ? 'full' : 'baseline',
  startedAt: new Date().toISOString(),
  environment: {
    platform: platform(),
    arch: arch(),
    os: release(),
    cpu: cpus()[0]?.model,
    node: process.version,
  },
  independent: [
    'Windows SolidWorks 实机验收（V05）',
    ...(!verifyExchange ? ['STEP 与 DXF 独立回读（V09）'] : []),
    ...(!verifyDrawing ? ['多页 PDF 独立回读（V09）'] : []),
    ...(!verifySheet ? ['直法兰切口 DXF 独立回读（N29）'] : []),
    ...(!verifyLaunch ? ['高级建模与连续加工 STEP 独立回读（v0.93）'] : []),
  ],
  checks: [],
}
function run(args) {
  return new Promise((done) => {
    const child = spawn(process.execPath, [cli, ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        SOLID_REWORK_DIR: reworkDirectory,
        ...(verifyLaunch ? { SOLID_VERIFY_LAUNCH: '1' } : {}),
        ...(verifySheet ? { SOLID_VERIFY_SHEET: '1' } : {}),
        ...(full
          ? {
              SOLID_DEPLOY_REPORT: join(evidenceDirectory, 'deployment.json'),
              SOLID_WORKFLOW_EVIDENCE: evidenceDirectory,
            }
          : {}),
      },
    })
    let evidence = ''
    const forward = (output) => (bytes) => {
      output.write(bytes)
      evidence = (evidence + bytes.toString()).slice(-10000)
    }
    child.stdout.on('data', forward(process.stdout))
    child.stderr.on('data', forward(process.stderr))
    child.on('error', (error) => {
      evidence += '\n' + error.message
    })
    child.on('close', (code, signal) => done({ code, signal, evidence: evidence.trim() }))
  })
}
for (const [name, args] of rows) {
  if (
    !['build', 'units', 'cloud-revisions', 'native-bridge-contract'].includes(name) &&
    report.checks[0]?.status !== 'passed'
  ) {
    report.checks.push({ name, status: 'blocked', reason: '生产构建失败' })
    continue
  }
  process.stdout.write('\n' + name + '\n')
  const start = performance.now()
  const result = await run(args)
  report.checks.push({
    name,
    status: result.code === 0 ? 'passed' : 'failed',
    elapsedMs: Math.round(performance.now() - start),
    ...result,
  })
  if (name === 'build' && result.code === 0) {
    report.buildIndexSha256 = createHash('sha256')
      .update(await readFile('dist/index.html'))
      .digest('hex')
  }
}
report.status = report.checks.every((check) => check.status === 'passed') ? 'passed' : 'failed'
report.finishedAt = new Date().toISOString()
const path = resolve(output)
await mkdir(dirname(path), { recursive: true })
await writeFile(path, JSON.stringify(report, null, 2) + '\n')
console.log('验收报告 ' + path)
if (report.status !== 'passed') process.exitCode = 1
