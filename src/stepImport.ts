import { build } from './model'
import { newPart } from './project'
import type { StepResult } from './step'

export function partFromStep(name: string, result: StepResult) {
  const bases = result.imported ? [result.imported] : result.importedBodies
  if (!bases?.length) throw Error(result.importIssue ?? 'STEP 中没有可装配的封闭实体')
  const part = newPart()
  part.name = name.replace(/\.ste?p$/i, '').trim() || part.name
  part.features = bases.map((imported, i) => ({
    id: i + 1,
    kind: 'stepBase',
    name: '导入基体' + (i + 1),
    p: {},
    imported,
    newBody: i > 0 || undefined,
  }))
  if (bases.length > 1)
    part.bodyOptions = Object.fromEntries(part.features.map((f) => [f.id, { name: f.name }]))
  build(part)
  return part
}

export function readStep(buffer: ArrayBuffer, signal: AbortSignal) {
  return new Promise<StepResult>((resolve, reject) => {
    signal.throwIfAborted()
    const worker = new Worker(new URL('./step.worker.ts', import.meta.url), { type: 'module' })
    function cleanup() {
      clearTimeout(timer)
      signal.removeEventListener('abort', abort)
      worker.terminate()
    }
    function abort() {
      cleanup()
      reject(signal.reason)
    }
    const timer = setTimeout(() => {
      cleanup()
      reject(Error('组件 STEP 读取超时'))
    }, 45000)
    signal.addEventListener('abort', abort, { once: true })
    worker.onmessage = ({ data }) => {
      cleanup()
      if (data.error) reject(Error(data.error))
      else resolve(data)
    }
    worker.onerror = (event) => {
      event.preventDefault()
      cleanup()
      reject(Error('无法加载 OpenCascade STEP 内核'))
    }
    worker.postMessage({ file: buffer }, [buffer])
  })
}
