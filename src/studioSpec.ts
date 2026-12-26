import type { XYZ } from './advancedSpec.ts'

export const finishes = [
  { name: '银铝', color: '#c7d1df', metal: 82, rough: 39 },
  { name: '钛灰', color: '#525d71', metal: 90, rough: 28 },
  { name: '黄铜', color: '#e7ac54', metal: 89, rough: 31 },
  { name: '海蓝', color: '#2264cf', metal: 55, rough: 33 },
  { name: '陶白', color: '#ebedf3', metal: 4, rough: 53 },
  { name: '赤铜', color: '#cb714b', metal: 88, rough: 36 },
]
export const backgrounds = [
  { name: '柔光灰', top: '#c3ccda', base: '#f2f5f9' },
  { name: '深空蓝', top: '#101726', base: '#323f56' },
  { name: '暖沙', top: '#ded1c2', base: '#f9f2e7' },
  { name: '纯白', top: '#ffffff', base: '#ffffff' },
  { name: '透明', top: 'transparent', base: 'transparent' },
]
export const ratios = [
  [4, 3],
  [1, 1],
  [16, 9],
  [3, 4],
]
export const sizes = [1024, 2048, 4096]
export function dimensions(ratio: number, size: number) {
  const [w, h] = ratios[ratio]
  const scale = size / Math.max(w, h)
  return [Math.round(w * scale), Math.round(h * scale)]
}
export const initialPhoto = (material: number) => ({
  ...(finishes[material] ?? finishes[0]),
  light: -35,
  keyPower: 100,
  fillPower: 100,
  exposure: 0,
  shadow: 62,
  background: 0,
})
export type Photo = ReturnType<typeof initialPhoto>

export type GraphNode =
  | { id: number; kind: 'color'; color: string }
  | { id: number; kind: 'value'; value: number }
  | { id: number; kind: 'checker' | 'stripes'; period: number }
  | { id: number; kind: 'mix'; from?: number; to?: number; factor?: number }
export type MaterialOutput = { color?: number; rough?: number; metal?: number }
export type MaterialGraph = { nodes: GraphNode[]; output: MaterialOutput }
export type StudioMaterial = MaterialGraph & { id: number; name: string }
export type FaceAppearance = { face: string; material: number }
export type StudioCamera = { angle: XYZ; target: XYZ; span: number; zoom: number }
export type StudioAppearance = {
  photo: Photo
  ratio: number
  size: number
  camera: StudioCamera
  materials: StudioMaterial[]
  faces: FaceAppearance[]
  baseGraph?: MaterialGraph
}

export const materialLimit = 8
export const nodeLimit = 16
export const faceLimit = 192
export const nodeNames: Record<GraphNode['kind'], string> = {
  color: '颜色',
  value: '数值',
  checker: '棋盘格',
  stripes: '条纹',
  mix: '颜色混合',
}
export const portNames = {
  color: '基础颜色',
  rough: '粗糙度',
  metal: '金属度',
  from: '颜色 A',
  to: '颜色 B',
  factor: '混合系数',
}
export const outputPorts = ['color', 'rough', 'metal'] as const
export const mixPorts = ['from', 'to', 'factor'] as const
export const outputType = (node: GraphNode) =>
  node.kind === 'color' || node.kind === 'mix' ? 'color' : 'number'
export const inputType = (port: keyof typeof portNames) =>
  (['color', 'from', 'to'] as string[]).includes(port) ? 'color' : 'number'
export const nodeInputs = (node: GraphNode) => (node.kind === 'mix' ? mixPorts.map((p) => node[p]) : [])

// The same walk rejects imported cycles and removes their sources from the editor's port choices.
export function dependsOn(
  nodes: GraphNode[],
  start: number,
  target: number,
  seen = new Set<number>(),
): boolean {
  if (start === target) return true
  if (seen.has(start)) return false
  seen.add(start)
  const node = nodes.find((n) => n.id === start)
  return !!node && nodeInputs(node).some((id) => id !== undefined && dependsOn(nodes, id, target, seen))
}
export function removeNode(graph: MaterialGraph, id: number): MaterialGraph {
  const nodes = graph.nodes
    .filter((n) => n.id !== id)
    .map((n) => {
      if (n.kind !== 'mix') return n
      return { ...n, ...Object.fromEntries(mixPorts.filter((p) => n[p] === id).map((p) => [p, undefined])) }
    })
  return {
    nodes,
    output: {
      ...graph.output,
      ...Object.fromEntries(outputPorts.filter((p) => graph.output[p] === id).map((p) => [p, undefined])),
    },
  }
}
export function newGraphNode(kind: GraphNode['kind'], id: number): GraphNode {
  switch (kind) {
    case 'color':
      return { id, kind, color: '#ce7c36' }
    case 'value':
      return { id, kind, value: 0.5 }
    case 'checker':
    case 'stripes':
      return { id, kind, period: 12 }
    case 'mix':
      return { id, kind }
  }
}
export function initialMaterial(id: number): StudioMaterial {
  return {
    id,
    name: '材质 ' + id,
    nodes: [
      { id: 1, kind: 'color', color: '#cd873c' },
      { id: 2, kind: 'value', value: 0.42 },
      { id: 3, kind: 'value', value: 0.65 },
    ],
    output: { color: 1, rough: 2, metal: 3 },
  }
}

const numberIn = (n: number, lo: number, hi: number) => Number.isFinite(n) && n >= lo && n <= hi
const intIn = (n: number, lo: number, hi: number) => Number.isInteger(n) && numberIn(n, lo, hi)
const isColor = (value: string) => typeof value === 'string' && /^#[a-f\d]{6}$/i.test(value)
const record = (v: unknown) => v && typeof v === 'object' && !Array.isArray(v)
const fields = (v: object, allowed: readonly string[]) => Object.keys(v).every((key) => allowed.includes(key))
const triple = (v: XYZ, max: number) =>
  Array.isArray(v) && v.length === 3 && v.every((n) => numberIn(n, -max, max))

function validGraph(graph: MaterialGraph) {
  if (
    !record(graph) ||
    !Array.isArray(graph.nodes) ||
    graph.nodes.length > nodeLimit ||
    !record(graph.output) ||
    !fields(graph.output, outputPorts)
  )
    return false
  if (
    !graph.nodes.every((n) => {
      if (!record(n) || !intIn(n.id, 1, 1e6) || !Object.hasOwn(nodeNames, n.kind)) return false
      if (n.kind === 'color') return fields(n, ['id', 'kind', 'color']) && isColor(n.color)
      if (n.kind === 'value') return fields(n, ['id', 'kind', 'value']) && numberIn(n.value, 0, 1)
      if (n.kind === 'mix') return fields(n, ['id', 'kind', ...mixPorts])
      return fields(n, ['id', 'kind', 'period']) && numberIn(n.period, 0.2, 1000)
    })
  )
    return false
  const byId = new Map(graph.nodes.map((n) => [n.id, n]))
  if (byId.size !== graph.nodes.length) return false
  const connected = (port: keyof typeof portNames, id?: number, target?: number) => {
    if (id === undefined) return true
    const node = byId.get(id)
    return (
      !!node &&
      inputType(port) === outputType(node) &&
      (target === undefined || !dependsOn(graph.nodes, id, target))
    )
  }
  return (
    outputPorts.every((p) => connected(p, graph.output[p])) &&
    graph.nodes.every((n) => n.kind !== 'mix' || mixPorts.every((p) => connected(p, n[p], n.id)))
  )
}

export function validateStudio(scene?: StudioAppearance) {
  if (scene === undefined) return
  if (!record(scene)) throw Error('渲染场景无效')
  const { photo, camera, ratio, size, materials, faces, baseGraph } = scene
  if (
    !record(photo) ||
    !isColor(photo.color) ||
    typeof photo.name !== 'string' ||
    photo.name.length > 64 ||
    !numberIn(photo.metal, 0, 100) ||
    !numberIn(photo.rough, 0, 100) ||
    !numberIn(photo.light, -180, 180) ||
    !numberIn(photo.keyPower, 0, 200) ||
    !numberIn(photo.fillPower, 0, 200) ||
    !numberIn(photo.exposure, -2, 2) ||
    !numberIn(photo.shadow, 0, 100) ||
    !intIn(photo.background, 0, backgrounds.length - 1) ||
    !intIn(ratio, 0, ratios.length - 1) ||
    !sizes.includes(size)
  )
    throw Error('渲染灯光、外观或画幅无效')
  if (
    !record(camera) ||
    !triple(camera.angle, Math.PI * 2) ||
    Math.abs(camera.angle[1]) > Math.PI / 2 + 1e-6 ||
    !triple(camera.target, 1e9) ||
    !numberIn(camera.span, 0.00001, 1e9) ||
    !numberIn(camera.zoom, 0.06, 24)
  )
    throw Error('渲染相机无效')
  if (
    !Array.isArray(materials) ||
    materials.length > materialLimit ||
    materials.some(
      (m) =>
        !record(m) ||
        !intIn(m.id, 1, 1e6) ||
        typeof m.name !== 'string' ||
        !m.name.trim() ||
        m.name.length > 40 ||
        !validGraph(m),
    ) ||
    (baseGraph !== undefined && !validGraph(baseGraph))
  )
    throw Error('渲染材质节点无效')
  const ids = new Set(materials.map((m) => m.id))
  if (
    ids.size !== materials.length ||
    !Array.isArray(faces) ||
    faces.length > faceLimit ||
    faces.some(
      (f) =>
        !record(f) ||
        typeof f.face !== 'string' ||
        f.face.length > 260 ||
        !/^\d+\/(?:surface\/[\w,/-]+(?:@[012],-?\d+,-?\d+)?|geometry\/[\d,.-]+)$/.test(f.face) ||
        !ids.has(f.material),
    ) ||
    new Set(faces.map((f) => f.face)).size !== faces.length
  )
    throw Error('逐面材质无效')
}
