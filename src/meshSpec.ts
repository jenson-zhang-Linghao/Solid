import type { XYZ } from './advancedSpec.ts'

export type EditableMesh = { vertices: XYZ[]; triangles: number[] }
export type MeshAxis = 0 | 1 | 2
export type MeshModifier =
  | { id: number; kind: 'subdivide'; enabled: boolean; levels: number }
  | {
      id: number
      kind: 'mirror'
      enabled: boolean
      axis: MeshAxis
      offset: number
      bisect: boolean
      side: 1 | -1
    }
export type MeshPort = 'mesh' | 'count' | 'step' | 'rows' | 'columns' | 'radius' | 'angle'
export type MeshLinks = Partial<Record<MeshPort, number>>
export type MeshNode = (
  | { kind: 'number'; value: number }
  | { kind: 'vector'; value: XYZ }
  | { kind: 'linear'; count: number; step: XYZ }
  | { kind: 'grid'; rows: number; columns: number; step: XYZ }
  | { kind: 'radial'; count: number; radius: number; angle: number; axis: MeshAxis; rotate: boolean }
) & { id: number; inputs?: MeshLinks }
export type MeshGraph = { nodes: MeshNode[]; output: number }
export type MeshCopy = { mesh: EditableMesh; modifiers: MeshModifier[]; graph: MeshGraph }
export const meshLimits = {
  faces: 45000,
  vertices: 45000,
  previewFaces: 180000,
  drawnFaces: 4500000,
  instances: 256,
  modifiers: 12,
  nodes: 24,
}
export const meshNodeNames: Record<MeshNode['kind'], string> = {
  number: '数值',
  vector: '向量',
  linear: '线性重复',
  grid: '矩形网格',
  radial: '环形重复',
}
export const meshPortNames: Record<MeshPort, string> = {
  mesh: '输入几何',
  count: '实例数',
  step: '间距向量',
  rows: '行数',
  columns: '列数',
  radius: '半径',
  angle: '分布角度',
}
export const meshPorts: Record<MeshNode['kind'], MeshPort[]> = {
  number: [],
  vector: [],
  linear: ['mesh', 'count', 'step'],
  grid: ['mesh', 'rows', 'columns', 'step'],
  radial: ['mesh', 'count', 'radius', 'angle'],
}
export const meshPortType = (p: MeshPort) => (p === 'mesh' ? 'mesh' : p === 'step' ? 'vector' : 'number')
export const meshNodeType = (n: MeshNode) => (n.kind === 'number' || n.kind === 'vector' ? n.kind : 'mesh')
export const isMeshGeometry = (n: MeshNode) => meshNodeType(n) === 'mesh'
export const emptyMeshGraph = (): MeshGraph => ({ nodes: [], output: 0 })
export function meshDependsOn(
  nodes: MeshNode[],
  source: number,
  target: number,
  seen = new Set<number>(),
): boolean {
  if (source === target) return true
  if (seen.has(source)) return false
  seen.add(source)
  const inputs = nodes.find((n) => n.id === source)?.inputs
  return Object.values(inputs ?? {}).some((id) => id !== undefined && meshDependsOn(nodes, id, target, seen))
}
export function nextMeshId(items: { id: number }[]) {
  let id = 1
  while (items.some((item) => item.id === id)) id++
  return id
}
export function addMeshNode(graph: MeshGraph, kind: MeshNode['kind'], step: XYZ): MeshGraph {
  const id = nextMeshId(graph.nodes)
  const inputs = { mesh: graph.output }
  const defaults: Record<MeshNode['kind'], MeshNode> = {
    number: { kind: 'number', id, value: 3 },
    vector: { kind: 'vector', id, value: step },
    linear: { kind: 'linear', id, inputs, count: 3, step: [step[0], 0, 0] },
    grid: { kind: 'grid', id, inputs, rows: 2, columns: 3, step },
    radial: {
      kind: 'radial',
      id,
      inputs,
      count: 6,
      radius: Math.max(step[0], step[1]),
      angle: 360,
      axis: 2,
      rotate: true,
    },
  }
  const node = defaults[kind]
  return { nodes: [...graph.nodes, node], output: isMeshGeometry(node) ? id : graph.output }
}
export function removeMeshNode(graph: MeshGraph, id: number): MeshGraph {
  const removed = graph.nodes.find((n) => n.id === id)
  const replacement = removed?.inputs?.mesh ?? 0
  const nodes = graph.nodes
    .filter((n) => n.id !== id)
    .map((n) => {
      if (!n.inputs) return n
      const inputs = { ...n.inputs }
      for (const port of meshPorts[n.kind]) {
        if (inputs[port] !== id) continue
        if (port === 'mesh') inputs.mesh = replacement
        else delete inputs[port]
      }
      return { ...n, inputs }
    })
  return { nodes, output: graph.output === id ? replacement : graph.output }
}

const record = (v: unknown) => v && typeof v === 'object' && !Array.isArray(v)
const between = (v: number, min: number, max: number) => Number.isFinite(v) && v >= min && v <= max
const integer = (v: number, min: number, max: number) => Number.isInteger(v) && between(v, min, max)
const tuple = (value: XYZ, max: number) =>
  Array.isArray(value) && value.length === 3 && value.every((v) => between(v, -max, max))
const unique = (items: { id: number }[]) => new Set(items.map((x) => x.id)).size === items.length

export function validateMeshData(mesh: EditableMesh) {
  if (
    !record(mesh) ||
    !Array.isArray(mesh.vertices) ||
    !Array.isArray(mesh.triangles) ||
    mesh.vertices.length < 3 ||
    mesh.vertices.length > meshLimits.vertices ||
    !mesh.triangles.length ||
    mesh.triangles.length % 3 !== 0 ||
    mesh.triangles.length > meshLimits.faces * 3 ||
    !mesh.vertices.every((point) => tuple(point, 1e6)) ||
    !mesh.triangles.every((index) => integer(index, 0, mesh.vertices.length - 1))
  )
    throw Error('网格副本的坐标、索引或大小无效')
  for (let i = 0; i < mesh.triangles.length; i += 3) {
    const a = mesh.vertices[mesh.triangles[i]]
    const b = mesh.vertices[mesh.triangles[i + 1]]
    const c = mesh.vertices[mesh.triangles[i + 2]]
    const x = b[0] - a[0],
      y = b[1] - a[1],
      z = b[2] - a[2]
    const u = c[0] - a[0],
      v = c[1] - a[1],
      w = c[2] - a[2]
    if (y * w === z * v && z * u === x * w && x * v === y * u) throw Error('网格副本包含退化的三角面')
  }
}
function validNode(n: MeshNode) {
  if (!record(n) || !integer(n.id, 1, 1e6) || !Object.hasOwn(meshNodeNames, n.kind)) return false
  if (
    n.inputs !== undefined &&
    (!record(n.inputs) || !Object.keys(n.inputs).every((p) => meshPorts[n.kind].includes(p as MeshPort)))
  )
    return false
  const count = (v: number) => integer(v, 1, meshLimits.instances)
  switch (n.kind) {
    case 'number':
      return between(n.value, -100000, 100000)
    case 'vector':
      return tuple(n.value, 100000)
    case 'linear':
      return count(n.count) && tuple(n.step, 100000)
    case 'grid':
      return count(n.rows) && count(n.columns) && tuple(n.step, 100000)
    case 'radial':
      return (
        count(n.count) &&
        between(n.radius, 0, 100000) &&
        between(n.angle, -360, 360) &&
        integer(n.axis, 0, 2) &&
        typeof n.rotate === 'boolean'
      )
  }
}
export function validateMeshGraph(graph: MeshGraph) {
  if (
    !record(graph) ||
    !Array.isArray(graph.nodes) ||
    graph.nodes.length > meshLimits.nodes ||
    !graph.nodes.every(validNode) ||
    !unique(graph.nodes)
  )
    throw Error('几何节点的参数或数量无效')
  const { nodes, output } = graph
  const byId = new Map(nodes.map((n) => [n.id, n]))
  if (output !== 0 && !(byId.has(output) && isMeshGeometry(byId.get(output)!)))
    throw Error('几何输出必须连接到几何节点')
  for (const n of nodes) {
    for (const port of meshPorts[n.kind]) {
      const id = n.inputs?.[port]
      if (id === undefined || (id === 0 && port === 'mesh')) continue
      const source = byId.get(id)
      if (!source || meshNodeType(source) !== meshPortType(port) || meshDependsOn(nodes, id, n.id))
        throw Error('几何节点有类型错误、失联或循环连接')
    }
  }
}
export function validateMeshCopy(copy?: MeshCopy) {
  if (copy === undefined) return
  if (!record(copy)) throw Error('网格工作区格式无效')
  const { mesh, modifiers, graph } = copy
  validateMeshData(mesh)
  if (
    !Array.isArray(modifiers) ||
    modifiers.length > meshLimits.modifiers ||
    !modifiers.every(
      (m) =>
        record(m) &&
        integer(m.id, 1, 1e6) &&
        typeof m.enabled === 'boolean' &&
        (m.kind === 'subdivide'
          ? integer(m.levels, 1, 3)
          : m.kind === 'mirror' &&
            integer(m.axis, 0, 2) &&
            between(m.offset, -1e6, 1e6) &&
            typeof m.bisect === 'boolean' &&
            [1, -1].includes(m.side)),
    ) ||
    !unique(modifiers)
  )
    throw Error('网格修改器参数无效')
  validateMeshGraph(graph)
}
