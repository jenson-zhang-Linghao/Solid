import { build, ready } from './model'
import type { StepBody } from './imported'
import { previewError } from './projection'
import type { WorkerJob, Reply } from './preview'

let cachedBase: StepBody | undefined
self.onmessage = async ({ data }: { data: WorkerJob }) => {
  const { id, part, section, baseline } = data
  try {
    if (data.reuseBase) {
      if (!cachedBase || data.reuseBase !== cachedBase.checksum) throw Error('预览基体已失效，请重新打开工程')
      for (const p of [part, baseline]) {
        const f = p?.features[0]
        if (f?.kind === 'stepBase' && !f.imported) f.imported = cachedBase
      }
    }
    cachedBase = part.features[0]?.imported
    await ready
    const mesh = build(part, section, data.sectionCut)
    const original = baseline ? build(baseline).volume : undefined
    const reply: Reply = { id, mesh, original }
    self.postMessage(reply, {
      transfer: [
        mesh.pos.buffer,
        mesh.index.buffer,
        mesh.ids.buffer,
        ...(mesh.patches ? [mesh.patches.buffer] : []),
        ...(mesh.surfaces ?? []).flatMap((surface) => [surface.pos.buffer,surface.index.buffer]),
      ],
    })
  } catch (e) {
    self.postMessage(previewError(id, e))
  }
}
