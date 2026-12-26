import { copyFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'

const output = process.argv[2] ?? 'dist'
const licenses = join(output, 'licenses')
await mkdir(licenses, { recursive: true })

const dependencies = ['lucide-react', 'manifold-3d', 'react', 'react-dom', 'replicad-opencascadejs', 'scheduler', 'three']
await Promise.all([
  ...dependencies.map((name) => copyFile(join('node_modules', name, 'LICENSE'), join(licenses, name + '.txt'))),
  copyFile('docs/licenses/OCCT-Exception.txt', join(licenses, 'OCCT-Exception.txt')),
  copyFile('THIRD_PARTY.md', join(output, 'THIRD_PARTY.md')),
])
