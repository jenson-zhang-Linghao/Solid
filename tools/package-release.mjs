import { access, chmod, cp, mkdir, mkdtemp, rename, rm } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import pkg from '../package.json' with { type: 'json' }

const root = fileURLToPath(new URL('..', import.meta.url))
const [output = 'artifacts/deployment/solid-' + pkg.version, ...extra] = process.argv.slice(2)
if (extra.length) throw Error('用法 npm run package:production -- [新发布目录]')
const target = resolve(output)
const parent = dirname(target)
await access(join(root, 'dist', 'index.html'))
await mkdir(parent, { recursive: true })
const staging = await mkdtemp(join(parent, '.solid-release-'))
try {
  for (const name of ['dist', 'server', 'deploy', 'package.json']) {
    await cp(join(root, name), join(staging, name), { recursive: true })
  }
  await cp(join(root, 'src'), join(staging, 'src'), {
    recursive: true,
    filter: (entry) => basename(entry) === 'src' || (entry.endsWith('.ts') && !entry.endsWith('.test.ts')),
  })
  await cp(join(root, 'docs', 'v0.94.md'), join(staging, 'DEPLOY.md'))
  await chmod(staging, 0o755)
  // Reserve a new name first. rename replaces only the empty directory we own.
  await mkdir(target)
  try {
    await rename(staging, target)
  } catch (error) {
    await rm(target, { force: true, recursive: true })
    throw error
  }
  console.log('生产发布包 ' + target)
} finally {
  await rm(staging, { force: true, recursive: true })
}
