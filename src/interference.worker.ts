import { configuredPart, validateAssembly, type Assembly } from './assembly'
import { posedPositions } from './assemblyGeometry'
import { build, interferenceVolumes, ready, type Shape } from './model'

self.onmessage = async ({ data: doc }: MessageEvent<Assembly>) => {
  try {
    await ready
    validateAssembly(doc)
    const cache = new Map<string, Shape>()
    let triangles = 0
    const inputs = doc.instances.map((item) => {
      const key = JSON.stringify([item.revisionId, item.configuration])
      let shape = cache.get(key)
      if (!shape) {
        const source = doc.revisions.find((r) => r.id === item.revisionId)!
        shape = build(configuredPart(source.part, item.configuration), false, undefined, 256)
        cache.set(key, shape)
      }
      triangles += shape.index.length / 3
      if (triangles > 500000) throw Error('装配超过本机干涉检查的网格上限')
      return { id: item.id, shape, positions: posedPositions(shape.pos, item, false) }
    })
    self.postMessage({ pairs: interferenceVolumes(inputs) })
  } catch (e) {
    self.postMessage({ error: e instanceof Error ? e.message : '干涉计算失败' })
  }
}
