import { assemblyTree, configuredPart, type Assembly, type Instance, type Vec } from './assembly'
import { axes, fromView, pointAt, zero } from './assemblyMath'
import type { Reference, References } from './assemblySolver'
import { planeFrame, toView } from './frame'
import { build, type Shape } from './model'
import type { Part } from './project'
import { faceName, topology } from './topology'
import { edgeName } from './finishing'
import { parseArcKey } from './rotary'

function rotaryAxis(id: string, face: ReturnType<typeof topology>['faces'][number], name?: string): Reference {
  const surface = face.rotary!
  const witness = id.split('@')[1]
  const fragment = witness?.split(',').map(Number)
  const suffix = fragment
    ? ' · 片段 ' + +(fragment[0] * 180 / (1e6 * Math.PI)).toFixed(1) + '° / ' +
      +(fragment[1] / 1e4).toFixed(1) + '%'
    : ''
  const roles: Record<string, string> = { wall: '外壁', inner: '内壁', shaft: '孔壁', entry: '孔口', top: '顶部', bottom: '底部' }
  const subtype = surface.role.split('-').at(-1)!
  return {
    id,
    kind: 'axis',
    label: (name ?? '#' + face.owner) + ' · ' +
      (surface.kind === 'cone' ? '圆锥面轴' : '圆柱面轴') + ' · ' + (roles[subtype] ?? surface.role) + suffix +
      (surface.copy ? ' · ' + surface.copy.map((v) => v / 1000).join(' / ') : ''),
    point: fromView(surface.start),
    direction: fromView(surface.axis),
  }
}

export type Component = { shape: Shape; refs: Map<string, Reference>; faceReferences: (string | undefined)[] }
const components = new WeakMap<Part, Map<string, Component>>()
export function geometry(part: Part, configuration: string) {
  let cache = components.get(part)
  if (!cache) components.set(part, (cache = new Map()))
  const existing = cache.get(configuration)
  if (existing) return existing
  const evaluated = configuredPart(part, configuration)
  const shape = build(evaluated)
  if (!shape.solids || !shape.pos.length) throw Error(part.name + ' · 配置没有可装配的实体')
  const names = new Map(evaluated.features.map((f) => [f.id, f.name]))
  const faces = topology(shape)
  const faceReferences: Component['faceReferences'] = []
  const planeReference = (id: string, face: ReturnType<typeof topology>['faces'][number]): Reference => {
    const plane = face.plane ?? 1
    const direction = face.basis?.n ?? (planeFrame(plane).n.map((n) => n * face.sign) as Vec)
    const at = shape.index[face.triangles[0] * 3] * 3
    const name = face.basis ? '斜平面' : faceName(plane, face.sign)
    return {
      id, kind: 'plane', label: names.get(face.owner) + ' · ' + name, direction,
      point: fromView(Array.from(shape.pos.subarray(at, at + 3)) as Vec),
    }
  }
  const rotaryEdgeAxis = (id: string, edge: ReturnType<typeof faces.projectable.get>): Reference | undefined => {
    if (!edge?.arc) return
    const { surface, center, normal, radius } = edge.arc
    return {
      id,
      kind: 'axis',
      label: (names.get(surface.owner) ?? '#' + surface.owner) + ' · ' +
        (edge.ref?.arc ? edgeName(edge.ref) : '圆边') + ' · Ø' + +(radius * 2).toFixed(3),
      direction: fromView(normal),
      point: fromView(center),
    }
  }
  const refs = new (class extends Map<string, Reference> {
    override get(id: string) {
      const current = super.get(id)
      if (current) return current
      if (id.startsWith('face:')) {
        const face = faces.resolveSurface(id.slice(5))
        return face && planeReference(id, face)
      }
      if (id.startsWith('face-axis:')) {
        const face = faces.resolveRotary(id.slice(10))
        return face && rotaryAxis(id, face, names.get(face.owner))
      }
      if (id.startsWith('edge:arc:') && parseArcKey(id.slice(5)))
        return rotaryEdgeAxis(id, faces.projectable.get(id.slice(5)))
    }
    override has(id: string) {
      return this.get(id) !== undefined
    }
  })()
  const add = (ref: Reference) => refs.set(ref.id, ref)
  for (const [key, face] of faces.surfaces) {
    const id = 'face:' + key
    add(planeReference(id, face))
    for (const triangle of face.triangles) faceReferences[triangle] = id
  }
  for (const [key, edge] of faces.projectable) {
    const ref = edge.ref ?? edge.holeRim?.ref
    if (!ref || Math.abs(ref.a) < 1 || Math.abs(ref.a) > 3) continue
    const index = Math.abs(ref.a) - 1
    const direction = fromView(axes[index])
    if (ref.arc) {
      const axis = rotaryEdgeAxis('edge:' + key, edge)
      if (axis) add(axis)
    } else if (edge.holeRim) {
      const { center, radius } = edge.holeRim
      const rim = ref.hole!
      const label =
        names.get(ref.owner) + ' · 孔 ' + (rim.member + 1) + (rim.rim === 'entry' ? ' 入口' : ' 肩部')
      add({
        id: 'edge:' + key,
        kind: 'axis',
        label: label + ' Ø' + +(radius * 2).toFixed(3),
        direction,
        point: fromView(center),
      })
    } else if (ref.b === 0 && !edge.corners.length) {
      const bounds = shape.bounds?.[ref.owner]
      if (!bounds) continue
      const center = bounds[0].map((n, i) => (n + bounds[1][i]) / 2) as Vec
      center[index] = bounds[ref.a > 0 ? 1 : 0][index]
      const label = names.get(ref.owner) + ' · 外圆轴' + (ref.a > 0 ? '（正端）' : '（反端）')
      add({ id: 'edge:' + key, kind: 'axis', label, direction, point: fromView(center) })
    }
  }
  for (const [key, face] of faces.rotaryFaces) {
    const id = 'face-axis:' + key
    add(rotaryAxis(id, face, names.get(face.owner)))
    for (const triangle of face.triangles) faceReferences[triangle] = id
  }
  axes.forEach((direction, i) => {
    const xyz = ['X', 'Y', 'Z'][i],
      plane = ['YZ', 'XZ', 'XY'][i]
    add({ id: 'axis:' + xyz, kind: 'axis', label: '基准轴 ' + xyz, direction, point: zero })
    add({ id: 'plane:' + plane, kind: 'plane', label: '基准面 ' + plane, direction, point: zero })
  })
  const data = { shape, refs, faceReferences }
  cache.set(configuration, data)
  return data
}

export function assemblyGeometry(doc: Assembly) {
  const members = new Map<number, Component>(),
    references: References = new Map()
  const revisions = new Map(doc.revisions.map((r) => [r.id, r]))
  let triangles = 0
  for (const item of doc.instances) {
    const definition = revisions.get(item.revisionId)!
    const data = geometry(definition.part, item.configuration)
    triangles += data.shape.index.length / 3
    if (triangles > 500000) throw Error('装配超过本机视口的网格上限（500,000 个三角面）')
    members.set(item.id, data)
    references.set(item.id, data.refs)
  }
  return { members, references }
}

export function posedPositions(local: Float32Array, item: Instance, viewport = true) {
  const result = new Float32Array(local.length)
  for (let i = 0; i < local.length; i += 3) {
    const xyz = pointAt(item, fromView([local[i], local[i + 1], local[i + 2]]))
    result.set(viewport ? toView(xyz) : xyz, i)
  }
  return result
}

const palette: Vec[] = [
  [0.86, 0.96, 1],
  [1.26, 1.05, 0.69],
  [0.88, 1.15, 0.89],
  [1.16, 0.91, 1.13],
  [0.89, 0.96, 1.22],
  [1.2, 0.92, 0.81],
]
export function sceneAssembly(doc: Assembly, members: Map<number, Component>, reveal: number[] = []) {
  const tree = assemblyTree(doc)
  const visible = doc.instances.filter((i) => !tree.hidden(i) || reveal.includes(i.id))
  const meshes = visible.map((i) => members.get(i.id)!.shape)
  const pos = new Float32Array(meshes.reduce((n, m) => n + m.pos.length, 0)),
    index = new Uint32Array(meshes.reduce((n, m) => n + m.index.length, 0)),
    ids = new Int32Array(index.length / 3)
  const colors = new Map<number, Vec>()
  const triangleStarts = new Map<number, number>()
  const families = [...new Set(doc.revisions.map((r) => r.family))]
  let p = 0,
    t = 0
  visible.forEach((item, i) => {
    const shape = meshes[i]
    triangleStarts.set(item.id, t / 3)
    pos.set(posedPositions(shape.pos, item), p)
    shape.index.forEach((v, j) => {
      index[t + j] = v + p / 3
    })
    ids.fill(item.id, t / 3, (t + shape.index.length) / 3)
    const family = doc.revisions.find((r) => r.id === item.revisionId)!.family
    colors.set(item.id, palette[families.indexOf(family) % palette.length])
    t += shape.index.length
    p += shape.pos.length
  })
  const shape: Shape = {
    pos,
    index,
    ids,
    solids: meshes.reduce((n, m) => n + m.solids, 0),
    volume: 0,
    area: 0,
  }
  return { shape, colors, triangleStarts }
}
