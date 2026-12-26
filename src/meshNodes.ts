import type { XYZ } from './advancedSpec'
import type { Pose } from './assembly'
import { add, axes, mul, pointAt, qMultiply, qRotation, rotate } from './assemblyMath'
import { meshLimits, validateMeshGraph, type MeshGraph, type MeshNode, type MeshPort } from './meshSpec'

export const singleMeshPose: Pose = { position: [0, 0, 0], rotation: [0, 0, 0, 1] }
const translation = (position: XYZ): Pose => ({ position, rotation: singleMeshPose.rotation })

export function meshInstances(graph: MeshGraph, faces: number): Pose[] {
  validateMeshGraph(graph)
  const byId = new Map(graph.nodes.map((n) => [n.id, n]))
  const results = new Map<number, Pose[]>([[0, [singleMeshPose]]])
  function number(node: MeshNode, port: MeshPort, fallback: number) {
    const source = byId.get(node.inputs?.[port] ?? 0)
    return source?.kind === 'number' ? source.value : fallback
  }
  function count(node: MeshNode, port: MeshPort, fallback: number) {
    const value = number(node, port, fallback)
    if (!Number.isInteger(value) || value < 1 || value > meshLimits.instances)
      throw Error('重复数量必须为 1 到 256 的整数')
    return value
  }
  function step(node: MeshNode, fallback: XYZ): XYZ {
    const source = byId.get(node.inputs?.step ?? 0)
    return source?.kind === 'vector' ? source.value : fallback
  }
  function budget(instances: number) {
    if (instances > meshLimits.instances) throw Error('几何输出最多支持 256 个实例')
    if (instances * faces > meshLimits.drawnFaces)
      throw Error('当前几何与实例数超过实时预览上限，请减少细分或重复数量')
  }
  function visit(id: number): Pose[] {
    const existing = results.get(id)
    if (existing) return existing
    const node = byId.get(id)!
    const source = visit(node.inputs?.mesh ?? 0)
    let pattern: Pose[]
    switch (node.kind) {
      case 'linear': {
        const n = count(node, 'count', node.count)
        const delta = step(node, node.step)
        budget(n * source.length)
        pattern = Array.from({ length: n }, (_, i) => translation(mul(delta, i)))
        break
      }
      case 'grid': {
        const rows = count(node, 'rows', node.rows)
        const columns = count(node, 'columns', node.columns)
        const [dx, dy] = step(node, node.step)
        budget(rows * columns * source.length)
        pattern = Array.from({ length: rows * columns }, (_, i) =>
          translation([(i % columns) * dx, Math.floor(i / columns) * dy, 0]),
        )
        break
      }
      case 'radial': {
        const n = count(node, 'count', node.count)
        const radius = number(node, 'radius', node.radius)
        const angle = number(node, 'angle', node.angle)
        if (radius < 0 || Math.abs(angle) > 360) throw Error('环形重复要求非负半径和 ±360° 内的角度')
        budget(n * source.length)
        const interval = n <= 1 ? 0 : angle / (Math.abs(angle) === 360 ? n : n - 1)
        const axis = axes[node.axis]
        const start = mul(axes[(node.axis + 1) % 3], radius)
        pattern = Array.from({ length: n }, (_, i) => {
          const rotation = qRotation(mul(axis, (i * interval * Math.PI) / 180))
          return {
            position: rotate(rotation, start),
            rotation: node.rotate ? rotation : singleMeshPose.rotation,
          }
        })
        break
      }
      default:
        throw Error('请选择一个几何输出')
    }
    const composed = pattern.flatMap((pose) =>
      source.map((local) => ({
        position: pointAt(pose, local.position),
        rotation: qMultiply(pose.rotation, local.rotation),
      })),
    )
    results.set(id, composed)
    return composed
  }
  return visit(graph.output)
}
