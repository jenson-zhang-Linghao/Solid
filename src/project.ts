import { planeFrame } from './frame.ts'
import { arcKey, validArc, type ArcRef } from './rotary.ts'
import { validateBody, type StepBody } from './imported.ts'
import { validateSketch, type Sketch } from './sketch.ts'
import { validateDrawing, type DrawingSheet } from './drawing.ts'
import { validateStudio, type StudioAppearance } from './studioSpec.ts'
import { validateMeshCopy, type MeshCopy } from './meshSpec.ts'
import { validateNativeSource, type NativeSource } from './nativeSolidWorks.ts'
import { validatePoints, type SpaceSweep, type GuidedLoft, type SideDraft, type SideShell, type RibPath } from './advancedSpec.ts'
import { isManufacturing, manufacturingDefaults, manufacturingLinks, type ManufacturingParameters } from './manufacturingSpec.ts'
import {
  separateKinds,
  threadSpec,
  clearanceDiameter,
  type BodyOption,
  type Clearance,
  type Extrusion,
  type Pattern,
  type Thread,
} from './solidFeatures.ts'
import {
  pruneParameterTargets,
  resolveParameters,
  validateDesignTable,
  type Parameters,
  type DesignTable,
} from './parameters.ts'
export class ProjectionFailure extends Error {
  readonly sketchId: number
  readonly reference: 'edge' | 'face' | 'finish'
  constructor(sketchId: number, message: string, reference: 'edge' | 'face' | 'finish' = 'edge') {
    super(message)
    this.sketchId = sketchId
    this.reference = reference
  }
}
export type FaceRef = {
  owner: number
  sign: number
  surface?: string
  frameAxis?: 0 | 1
  anchor?: [number, number, number]
}
export type EdgeRef = {
  owner: number
  a: number
  b: number
  segment?: [string, string]
  anchor?: [number, number]
  hole?: { member: number; rim: 'entry' | 'shoulder' }
  arc?: ArcRef
}
export const edgeKey = (e: EdgeRef) =>
  e.arc ? arcKey(e.arc) :
    e.segment ? 'segment:' + e.segment.join('|') + (e.anchor ? '@' + e.anchor.join(',') : '') :
    e.hole ? [e.owner, e.a, e.hole.member, e.hole.rim].join('/') : [e.owner, e.a, e.b].join('/')
export const edgeCurve = (ref: EdgeRef) => ref.arc?.open ? 'arc' : ref.b ? 'line' : 'circle'
export type RibPattern = {
  count: number
  mode: 'start' | 'center' | 'equal'
  step: number | null
  skip: number[]
}
export type ArcPattern = { count: number; angle: number; skip: number[] }
export const isShellRib = (kind?: string) => kind === 'shellRib' || kind === 'radialRib'
export type Feature = ManufacturingParameters & {
  spaceSweep?: SpaceSweep
  guidedLoft?: GuidedLoft
  sideDraft?: SideDraft
  sideShell?: SideShell
  ribPath?: RibPath
  endRadius?: number
  circlePeakRadius?: number
  rootRadius?: number
  extrusion?: Extrusion
  pattern?: Pattern
  thread?: Thread
  clearance?: Clearance
  newBody?: boolean
  targetBody?: number
  toolBody?: number
  postId?: number
  arcPattern?: ArcPattern
  ribPattern?: RibPattern
  imported?: StepBody
  axisId?: number
  edges?: EdgeRef[]
  face?: FaceRef
  id: number
  name: string
  kind: string
  p: Record<string, number>
  off?: boolean
  sketch?: Sketch
  baseId?: number
  sketchId?: number
  endSketchId?: number
  middleSketchIds?: number[]
  loops?: number[]
  reverse?: boolean
  through?: boolean
  sourceId?: number
  planeId?: number
  needsSource?: boolean
}
export type Part = {
  schemaVersion: 2
  unit: 'mm'
  nextId?: number
  name: string
  features: Feature[]
  material: number
  parameters?: Parameters
  designTable?: DesignTable
  bodyOptions?: Record<number, BodyOption>
  drawing?: DrawingSheet
  appearance?: StudioAppearance
  meshCopy?: MeshCopy
  nativeSource?: NativeSource
}
export const materials = [
  { name: '铝合金 6061', density: 2.7, color: [1, 1, 1] },
  { name: '不锈钢 304', density: 7.93, color: [0.82, 0.82, 0.83] },
  { name: '黄铜 H62', density: 8.43, color: [1.21, 0.94, 0.52] },
  { name: 'ABS 塑料', density: 1.05, color: [0.42, 0.69, 1.15] },
]
export const planes = ['前视基准面', '上视基准面', '右视基准面']
export const sample: Part = {
  schemaVersion: 2,
  unit: 'mm',
  name: '轴承支座',
  material: 0,
  features: [
    { id: 1, name: '凸台-拉伸1', kind: 'base', p: { w: 164, d: 88, h: 15 } },
    { id: 2, name: '圆角1', kind: 'round', p: { r: 13 } },
    { id: 3, name: '凸台-拉伸2', kind: 'arch', p: { r: 39, z: 63, d: 32 } },
    { id: 4, name: '凸台-拉伸3', kind: 'boss', p: { r: 34, d: 50 } },
    { id: 5, name: '切除-拉伸1', kind: 'bore', p: { r: 22, r2: 26, depth: 5 } },
    { id: 6, name: '筋1', kind: 'rib', p: { d: 12, w: 29, h: 42 } },
    { id: 7, name: '异型孔1', kind: 'holes', p: { r: 6.5, r2: 10, depth: 6, margin: 16 } },
    { id: 8, name: '倒角1', kind: 'bevel', p: { c: 1.2 } },
  ],
}
export const defaults: Record<string, Record<string, number>> = {
  ...manufacturingDefaults,
  spaceSweep: { diameter: 8, bend: 16, scale: 1 },
  guidedLoft: {},
  pathRib: { thickness: 3, h: 10 },
  stepBase: {},
  bodyBoolean: { mode: 2, keep: 1 },
  sketch: { plane: 1, offset: 0 },
  loft: { wall: 0, inlet: 0, outlet: 0 },
  loftCut: { wall: 0, inlet: 0, outlet: 0 },
  draft: { plane: 1, angle: 3 },
  mountPost: { layout: 1, x: 0, y: 0, diameter: 12, bore: 5, h: 14, depth: 10 },
  radialRib: { azimuth: 0, inner: 16, thickness: 3, h: 12 },
  shellRib: { axis: 0, thickness: 3, h: 12, offset: 0 },
  shell: { plane: 1, wall: 2 },
  sweepCut: { form: 1, diameter: 8, inset: 0, depth: 4, bend: 10 },
  sweep: { diameter: 12, wall: 2, bend: 15 },
  profileBoss: { h: 10 },
  profileCut: { h: 10 },
  box: { plane: 1, x: 0, y: 0, w: 42, d: 28, offset: 0, h: 30 },
  circle: { plane: 1, x: 0, y: 0, r: 18, offset: 0, h: 35 },
  cut: { plane: 1, x: 0, y: 0, r: 12, offset: -1, h: 120 },
  spin: { plane: 1, x: 0, y: 0, r: 32, inner: 18, offset: 0, h: 25, angle: 360 },
  groove: { plane: 1, x: 0, y: 0, r: 34, inner: 30, offset: 9, h: 8, angle: 360 },
  hole: { plane: 1, x: 0, y: 0, r: 5, r2: 8, depth: 4, offset: 15, h: 40 },
  drill: { plane: 1, x: 0, y: 0, form: 1, diameter: 6.6, head: 11, depth: 6.5, h: 8 },
  revolveBoss: { angle: 360 },
  revolveCut: { angle: 360 },
  edgeRound: { r: 2 },
  edgeBevel: { c: 1 },
  round: { r: 9 },
  bevel: { c: 1 },
  linear: { axis: 0, step: 30, count: 3 },
  mirror: { axis: 0, offset: 0 },
  polar: { axis: 1, count: 4, angle: 360 },
  plane: { plane: 1, offset: 20 },
}
export const labels: Record<string, string> = {
  thickness: '厚度',
  tolerance: '缝合公差',
  kFactor: 'K 因子',
  length: '长度',
  bendRadius: '内弯半径',
  bendAngle: '折弯角',
  clock: '截面转角',
  scale: '末端比例',
  inlet: '起点直段',
  outlet: '终点直段',
  wall: '壁厚',
  bend: '弯曲半径',
  diameter: '孔径',
  head: '沉孔直径',
  w: '宽度',
  d: '深度',
  h: '高度',
  r: '半径',
  inner: '内半径',
  r2: '沉孔半径',
  depth: '沉孔深度',
  z: '轴心高度',
  margin: '边距',
  c: '倒角距离',
  offset: '偏移距离',
  x: '水平位置',
  y: '垂直位置',
  angle: '角度',
  tilt: '倾角',
  azimuth: '方位角',
  axis: '方向',
  step: '间距',
  count: '实例数',
  plane: '草图平面',
}
function validate(f: Feature) {
  if (f.kind === 'mountPost') {
    if (![1, 4].includes(f.p.layout)) return '安装柱布局无效'
    if (!(f.p.diameter > 0 && f.p.bore > 0 && f.p.bore < f.p.diameter)) return '孔径须大于零且小于柱外径'
    if (!(f.p.h > 0 && f.p.depth > 0)) return '柱高和孔深须大于零'
    const { form, head, recess, bore, diameter } = f.p
    if (form !== undefined) {
      if (![1, 2, 3].includes(form)) return '安装柱孔型无效'
      if (form !== 1 && !(head > bore && head < diameter)) return '沉孔直径须大于孔径且小于柱外径'
      if (form === 2 && !(recess > 0)) return '沉孔深度须大于零'
    }
  }
  if (f.arcPattern !== undefined) {
    const a = f.arcPattern
    if (!a || f.kind !== 'radialRib' || !Number.isFinite(a.angle) || a.angle <= 0 || a.angle > 360)
      return '阵列角度范围须大于 0° 且不超过 360°'
  }
  if (f.kind === 'radialRib' && !(f.p.inner > 0)) return '内端半径须大于零'
  if (f.ribPattern !== undefined) {
    const a = f.ribPattern
    if (!a || f.kind !== 'shellRib' || !['start', 'center', 'equal'].includes(a.mode))
      return '加强筋阵列模式无效'
    if (a.mode === 'equal') {
      if (a.step !== null || f.p.offset !== 0) return '自动均分由内底尺寸决定，偏移须为零'
    } else if (typeof a.step !== 'number' || !Number.isFinite(a.step) || a.step <= 0 || a.step > 1000)
      return '中心间距须大于 0 且不超过 1000 mm'
  }
  if (f.ribPattern || f.arcPattern) {
    const a = (f.ribPattern ?? f.arcPattern)!
    if (!Number.isInteger(a.count) || a.count < 2 || a.count > 32) return '阵列位置数应为 2 到 32 的整数'
    if (
      !Array.isArray(a.skip) ||
      a.skip.length >= a.count ||
      new Set(a.skip).size !== a.skip.length ||
      !a.skip.every((i) => Number.isInteger(i) && i >= 1 && i <= a.count)
    )
      return '跳过位置无效，请至少保留一根筋'
  }
  if (isShellRib(f.kind)) {
    if (f.kind === 'shellRib' && ![0, 1].includes(f.p.axis)) return '加强筋方向无效'
    if (!(f.p.thickness > 0)) return '筋厚须大于零'
    if (!(f.p.h > 0)) return '筋高须大于零'
    if (f.kind === 'shellRib' && !Number.isFinite(f.p.offset)) return '请输入中心偏移'
  }
  if (f.kind === 'draft' && !(f.p.angle > 0 && f.p.angle < 90)) return '拔模角度须大于 0° 且小于 90°'
  if (f.kind === 'shell') {
    if (!(f.p.wall > 0)) return '壁厚必须大于零'
    if ('bottom' in f.p && !(f.p.bottom > 0)) return '底厚必须大于零，需要移除底壁时请选择双端开口'
  }
  if (isLoft(f.kind)) {
    if (!Number.isFinite(f.p.wall) || f.p.wall < 0) return '薄壁模式的截面壁厚必须大于零'
    if (![f.p.inlet, f.p.outlet].every((v) => Number.isFinite(v) && v >= 0)) return '直段长度不能为负或空白'
  }
  if (f.kind === 'sweepCut') {
    if (![1, 2].includes(f.p.form)) return '扫描切除截面类型无效'
    if (!(f.p.diameter > 0)) return f.p.form === 1 ? '截面直径必须大于零' : '槽宽必须大于零'
    if (!(f.p.depth > 0)) return '槽深必须大于零'
    if (!(f.p.inset >= 0)) return '中心偏移不能为负，请切换偏移方向'
    if (!(f.p.bend > 0)) return '弯曲半径必须大于零'
  }
  if (f.kind === 'sweep') {
    if (!Number.isFinite(f.p.diameter) || f.p.diameter <= 0) return '截面直径必须大于零'
    if (!Number.isFinite(f.p.wall) || f.p.wall < 0 || f.p.wall >= f.p.diameter / 2)
      return '空心圆管的壁厚应大于零且小于外径的一半'
    if (!Number.isFinite(f.p.bend) || f.p.bend <= 0) return '弯曲半径必须大于零'
  }
  for (const [k, v] of Object.entries(f.p)) {
    if (isLoft(f.kind) && v === 0) continue
    if (k === 'wall' && v === 0) continue
    if (isManufacturing(f.kind) && Number.isFinite(v)) {
      if ((k === 'bendAngle' || k === 'clock') && Math.abs(v) <= 360) continue
      if (['kFactor','length'].includes(k) && v === 0) continue
    }
    if (k === 'tilt' || k === 'azimuth') {
      const limit = k === 'tilt' ? 180 : 360
      if (!Number.isFinite(v) || Math.abs(v) > limit)
        return labels[k] + '须在 −' + limit + '° 至 ' + limit + '° 之间'
      continue
    }
    if (
      !Number.isFinite(v) ||
      Math.abs(v) > 1000 ||
      (!['plane', 'axis', 'offset', 'inset', 'x', 'y', 'inner'].includes(k) && v <= 0)
    )
      return '请输入有效尺寸，最大值为 1000 mm'
    if (k === 'count' && (v < 2 || v > 32 || v % 1)) return '实例数应为 2 到 32 的整数'
    if (k === 'angle' && v > 360) return '角度不能超过 360°'
    if (k === 'inner' && v < 0) return '内半径不能为负'
  }
  return ''
}

export const limit = 100
export const isBase = (f: Feature) =>
  !f.spaceSweep?.cut && [
    'surfaceThicken',
    'sheetBase',
    'weldMember',
    'spaceSweep',
    'guidedLoft',
    'loft',
    'sweep',
    'stepBase',
    'revolveBoss',
    'profileBoss',
    'box',
    'circle',
    'spin',
    'base',
    'arch',
    'boss',
    'rib',
  ].includes(f.kind)
export const canHost = (f: Feature) =>
  !f.spaceSweep?.cut && ['loft', 'guidedLoft', 'spaceSweep', 'stepBase', 'profileBoss', 'box', 'circle', 'base', 'arch', 'boss',
    'surfaceThicken', 'sheetBase', 'weldMember'].includes(f.kind)
export const isSweep = (kind?: string) => kind === 'sweep' || kind === 'sweepCut'
export const isLoft = (kind?: string) => kind === 'loft' || kind === 'loftCut'
export const isRevolve = (k: string) => k === 'revolveBoss' || k === 'revolveCut'
export const isProfile = (k: string) => isRevolve(k) || k === 'profileBoss' || k === 'profileCut'
export const isPattern = (kind: string) => ['linear', 'polar', 'mirror'].includes(kind)
export const isFinish = (kind: string) => kind === 'edgeRound' || kind === 'edgeBevel'
export const canCopy = (f: Feature) =>
  !isFinish(f.kind) &&
  !isManufacturing(f.kind) &&
  ![
    'mountPost',
    'radialRib',
    'shellRib',
    'pathRib',
    'draft',
    'shell',
    'stepBase',
    'bodyBoolean',
    'round',
    'bevel',
    'plane',
    'sketch',
  ].includes(f.kind)
export const nextFeatureId = (part: Part) => Math.max(part.nextId ?? 1, ...part.features.map((f) => f.id + 1))
export const newPart = (name = '零件1'): Part => ({
  schemaVersion: 2,
  unit: 'mm',
  name,
  features: [],
  material: 0,
})

const templateParents: Record<string, string[]> = {
  arch: ['base'],
  boss: ['arch'],
  bore: ['arch', 'boss'],
  rib: ['arch', 'base'],
  holes: ['base'],
}
const validAnchor = (v: number[] | undefined, length: number) =>
  Array.isArray(v) && v.length === length && [0, 1, 2].includes(v[0]) &&
  v.slice(1).every((n) => Number.isSafeInteger(n) && Math.abs(n) <= 1e10)
function validateEdge(ref: EdgeRef) {
  if (
    !ref ||
    !Number.isInteger(ref.owner) ||
    ref.owner < 1 ||
    ref.owner > 2147483647 ||
    ![1, 2, 3].includes(Math.abs(ref.a)) ||
    !Number.isInteger(ref.a) ||
    !Number.isInteger(ref.b) ||
    (ref.b !== 0 && (Math.abs(ref.b) <= Math.abs(ref.a) || Math.abs(ref.b) > 3)) ||
    (ref.arc !== undefined && (!validArc(ref.arc) || ref.arc.surface.owner !== ref.owner ||
      ref.a !== 1 || ref.b !== 0 || ref.hole !== undefined || ref.segment !== undefined)) ||
    (ref.anchor !== undefined && (!ref.segment || !validAnchor(ref.anchor, 2))) ||
    (ref.segment !== undefined && (ref.hole !== undefined || ref.b === 0 || !Array.isArray(ref.segment)
      || ref.segment.length !== 2 || ref.segment[0] >= ref.segment[1] ||
      !ref.segment.every((key) => typeof key === 'string' && /^\d+\/(?:[0-2]\/-?1|p\d+|n-?\d+,-?\d+,-?\d+)$/.test(key)))) ||
    (ref.hole !== undefined &&
      (!ref.hole ||
        ref.b !== 0 ||
        ![0, 1, 2, 3, 4, 5].includes(ref.hole.member) ||
        !['entry', 'shoulder'].includes(ref.hole.rim)))
  )
    throw Error('边引用无效')
}
// Keep v0.11 two-section projects valid without migration.
export const loftIds = (f: Feature) => [f.sketchId!, ...(f.middleSketchIds ?? []), f.endSketchId!]
export function withLoftIds(f: Feature, ids: number[]): Feature {
  if (ids.length < 2) throw Error('放样至少需要两个截面')
  return {
    ...f,
    sketchId: ids[0],
    endSketchId: ids.at(-1),
    middleSketchIds: ids.length > 2 ? ids.slice(1, -1) : undefined,
  }
}
export function dependencies(fs: Feature[]) {
  const parents = new Map<number, number[]>()
  const previous = new Map<number, Feature>()
  const blocked = new Map<number, string>()
  const disabled = new Set<number>()
  const first = new Map<string, number>()
  let missing: ProjectionFailure | undefined
  for (const f of fs) {
    const ids: number[] = []
    const link = (id: number | undefined, role: string, valid: (p: Feature) => boolean) => {
      const parent = id === undefined ? undefined : previous.get(id)
      if (!parent || !valid(parent)) throw Error(f.name + ' 的' + role + '不存在、类型错误或引用了后续特征')
      ids.push(parent.id)
    }
    try { manufacturingLinks(f,link) }
    catch (e) { throw Error(f.name + ' · ' + (e instanceof Error ? e.message : String(e))) }
    if (isManufacturing(f.kind) && (f.targetBody !== undefined || f.newBody !== undefined))
      throw Error(f.name + ' 通过自身引用确定实体，不能指定其他目标')
    if (f.kind === 'spaceSweep') {
      validatePoints(f.spaceSweep?.path, 3, 2)
      if (f.spaceSweep?.sketch !== undefined) link(f.spaceSweep.sketch, '扫描截面', (s) => s.kind === 'sketch')
      if ((f.spaceSweep?.curve !== undefined && f.spaceSweep.curve !== 'spline') ||
          (f.spaceSweep?.wall !== undefined && (!Number.isFinite(f.spaceSweep.wall) || f.spaceSweep.wall <= 0 ||
            f.spaceSweep.sketch !== undefined || 2 * f.spaceSweep.wall >= f.p.diameter * Math.min(1, f.p.scale))))
        throw Error('圆管壁厚须小于两端的最小外半径，草图截面可直接绘制内环')
      if (f.p.scale > 5) throw Error('末端比例须小于或等于 5')
      if ((f.spaceSweep?.cut !== undefined && typeof f.spaceSweep.cut !== 'boolean') ||
          (f.spaceSweep?.cut && f.newBody)) throw Error(f.name + ' · 空间扫描切除须使用已有目标实体')
    } else if (f.spaceSweep !== undefined) throw Error('空间路径仅用于空间扫描')
    if (f.kind === 'guidedLoft') {
      const spec = f.guidedLoft
      if (!spec || !Array.isArray(spec.sections) || spec.sections.length < 2 || spec.sections.length > 8 ||
        new Set(spec.sections).size !== spec.sections.length || ![0,1,2].includes(spec.start) || ![0,1,2].includes(spec.end))
        throw Error('请选择 2 至 8 个不同截面及端部条件')
      spec.sections.forEach((id) => link(id, '放样截面', (s) => s.kind === 'sketch'))
      if (spec.guide !== undefined) validatePoints(spec.guide, 3, 2)
      if (spec.secondGuide !== undefined) {
        if (!spec.guide) throw Error('第二引导线需要第一引导线')
        validatePoints(spec.secondGuide, 3, 2)
      }
    } else if (f.guidedLoft !== undefined) throw Error('引导线仅用于引导线放样')
    if (f.sideDraft !== undefined) {
      const d = f.sideDraft
      if (f.kind !== 'draft' || !d || !Array.isArray(d.angles) || d.angles.length !== 4 ||
        !d.angles.every((a) => Number.isFinite(a) && Math.abs(a) < 75) ||
        (d.split !== undefined && (d.split !== true || d.neutral <= 0 || d.neutral >= 1)) ||
        !d.angles.some(Boolean) || !Number.isFinite(d.neutral) || d.neutral < 0 || d.neutral > 1)
        throw Error('逐面拔模需要四个角度及有效分型面位置')
    }
    if (f.sideShell !== undefined) {
      const s = f.sideShell
      if (f.kind !== 'shell' || !s || !Array.isArray(s.walls) || s.walls.length !== 4 ||
        !s.walls.every((w) => Number.isFinite(w) && w > 0 && w <= 1000) ||
        !Array.isArray(s.openings) || s.openings.length > 3 || new Set(s.openings).size !== s.openings.length ||
        !s.openings.every((i) => [0,1,2,3].includes(i))) throw Error('侧面开口或逐面壁厚无效')
    }
    if (f.endRadius !== undefined && (f.kind !== 'edgeRound' || !Number.isFinite(f.endRadius) || f.endRadius <= 0 || f.endRadius > 1000))
      throw Error('末端圆角半径无效')
    if (f.circlePeakRadius !== undefined && (f.kind !== 'edgeRound' || f.endRadius !== undefined ||
      f.edges?.length !== 1 || f.edges[0]?.b !== 0 || f.edges[0]?.arc || !Number.isFinite(f.circlePeakRadius) ||
      f.circlePeakRadius <= 0 || f.circlePeakRadius > 1000))
      throw Error('周向变半径需要单条完整圆边和有效的对侧半径')
    if (f.rootRadius !== undefined && (f.kind !== 'mountPost' || !Number.isFinite(f.rootRadius) || f.rootRadius < 0 || f.rootRadius > 1000))
      throw Error('柱根圆角无效')
    if (f.kind === 'pathRib') {
      const rib = f.ribPath
      if (!rib || !Number.isFinite(rib.root) || rib.root < 0 || rib.root > 1000 ||
        (rib.curve !== undefined && rib.curve !== 'spline') ||
        (rib.member !== undefined && (f.postId === undefined || ![0,1,2,3].includes(rib.member))))
        throw Error('加强筋路径、柱位置或根部圆角无效')
      validatePoints(rib.path, 2, f.postId === undefined ? 2 : 1)
    } else if (f.ribPath !== undefined) throw Error('该特征不支持筋路径')
    if (
      (f.newBody !== undefined && (typeof f.newBody !== 'boolean' || !separateKinds.has(f.kind))) ||
      (f.newBody && f.targetBody !== undefined)
    )
      throw Error(f.name + ' 的实体输出方式无效')
    if (f.targetBody !== undefined) link(f.targetBody, '目标实体', isBase)
    if (f.kind === 'bodyBoolean') {
      if (
        f.targetBody === undefined ||
        f.targetBody === f.toolBody ||
        ![1, 2, 3].includes(f.p.mode) ||
        ![1, 2].includes(f.p.keep)
      )
        throw Error('请选择不同的目标实体和工具实体')
      link(f.toolBody, '工具实体', isBase)
    } else if (f.toolBody !== undefined) throw Error('该特征不支持工具实体')
    threadSpec(f)
    clearanceDiameter(f)
    if (f.extrusion !== undefined) {
      const e = f.extrusion
      if (
        !e ||
        !['profileBoss', 'profileCut'].includes(f.kind) ||
        f.through ||
        !['face', 'datum', 'next', 'twoSides'].includes(e.kind)
      )
        throw Error('拉伸终止条件无效')
      if (e.kind === 'face') {
        if (!e.face || ![1, -1].includes(e.face.sign) || ![0, 1, 2].includes(e.plane) ||
          (e.face.anchor !== undefined && !validAnchor(e.face.anchor, 3)))
          throw Error('终止面引用无效')
        link(e.face.owner, '终止面', (p) => canHost(p) || p.kind === 'draft' || p.kind === 'shell')
      }
      if (e.kind === 'datum') link(e.id, '终止基准面', (p) => p.kind === 'plane')
      if (e.kind === 'twoSides' && !(Number.isFinite(e.back) && e.back > 0 && e.back <= 1000))
        throw Error('反侧深度须大于 0 且不超过 1000 mm')
    }
    if (isFinish(f.kind)) {
      if (!Array.isArray(f.edges) || !f.edges.length || f.edges.length > 32)
        throw Error('请选择 1 至 32 条外边')
      const seen = new Set<string>()
      for (const ref of f.edges) {
        validateEdge(ref)
        const key = edgeKey(ref)
        if (seen.has(key)) throw Error('边引用重复')
        seen.add(key)
        if (ref.arc) {
          for (const id of new Set([ref.owner, ref.arc.cap])) {
            if (!previous.has(id) && !fs.some((p) => p.id === id))
              missing ??= new ProjectionFailure(f.id, f.name + ' · 圆边的相邻面已不存在，请重选', 'finish')
            else link(id, '圆边相邻面', (p) => p.kind !== 'sketch' && p.kind !== 'plane')
          }
        } else if (ref.segment) {
          for (const s of ref.segment) link(Number(s.split('/')[0]), '相邻面所属特征', (p) => p.kind !== 'sketch' && p.kind !== 'plane')
        } else if (!ids.includes(ref.owner)) {
          if (!previous.has(ref.owner) && !fs.some((p) => p.id === ref.owner))
            missing ??= new ProjectionFailure(f.id, f.name + ' · 边所属特征已不存在，请重选', 'finish')
          else link(ref.owner, '边所属特征', ref.hole ? (p) => p.kind === 'drill' || p.kind === 'mountPost' : canHost)
        }
        if ((ref.hole || ref.arc) && f.endRadius !== undefined) throw Error('变半径圆角需要直边')
      }
    } else if (f.edges !== undefined) throw Error('该特征不支持边引用')
    if (isRevolve(f.kind)) {
      if (!Number.isInteger(f.axisId) || f.axisId! <= 0) throw Error('请选择旋转轴')
    } else if (f.axisId !== undefined) throw Error('该特征不支持旋转轴')
    if (f.kind === 'draft' && !f.face) throw Error('拔模需要选择中性面')
    if (f.kind === 'shell' && !f.face) throw Error('抽壳需要选择开口面')
    if (f.kind === 'drill' && (!f.face || ![1, 2, 3].includes(f.p.form)))
      throw Error('孔向导需要有效的孔型和支撑面')
    if ((f.kind === 'loftCut' || f.kind === 'sweepCut') && f.baseId === undefined)
      throw Error(f.name + ' 缺少切除基体')
    if (f.postId !== undefined) {
      if (f.kind !== 'radialRib' && f.kind !== 'pathRib') throw Error(f.name + ' 不支持安装柱引用')
      link(f.postId, '关联安装柱', (p) => p.kind === 'mountPost' && p.baseId === f.baseId)
    }
    if (f.kind === 'mountPost' || isShellRib(f.kind) || f.kind === 'pathRib') {
      link(f.baseId, f.kind === 'mountPost' ? '安装柱所属抽壳' : '加强筋所属抽壳', (p) => p.kind === 'shell')
      const shell = previous.get(f.baseId!)!
      if (shell.through) blocked.set(f.id, shell.name + ' 为双端开口，内底面已停用。切回单端开口可恢复。')
    } else if (f.baseId !== undefined) {
      if (f.kind !== 'profileCut' && f.kind !== 'revolveCut' && f.kind !== 'loftCut' && f.kind !== 'sweepCut')
        throw Error(f.name + ' 不支持切除基体引用')
      link(f.baseId, '切除基体', (p) => isBase(p) || p.kind === 'shell')
    }
    if (
      f.middleSketchIds !== undefined &&
      (!isLoft(f.kind) || !Array.isArray(f.middleSketchIds) || f.middleSketchIds.length > limit - 2)
    )
      throw Error('中间截面引用无效')
    if (!isLoft(f.kind) && f.endSketchId !== undefined) throw Error('该特征不支持终点截面')
    if (isLoft(f.kind)) {
      if (f.loops !== undefined || f.reverse !== undefined) throw Error('放样不支持拉伸参数')
      const sections = loftIds(f)
      if (new Set(sections).size !== sections.length) throw Error('请选择不同的截面草图，不能重复引用')
      link(f.sketchId, '起点截面', (parent) => parent.kind === 'sketch')
      f.middleSketchIds?.forEach((id, i) =>
        link(id, '中间截面 ' + (i + 1), (parent) => parent.kind === 'sketch'),
      )
      link(f.endSketchId, '终点截面', (parent) => parent.kind === 'sketch')
    } else if (isSweep(f.kind)) {
      if (f.loops !== undefined || (f.kind === 'sweep' && f.reverse !== undefined))
        throw Error('扫描不支持轮廓选择或反向拉伸')
      link(f.sketchId, '路径草图', (parent) => parent.kind === 'sketch')
    } else if (isProfile(f.kind)) {
      link(f.sketchId, '草图', (parent) => parent.kind === 'sketch')
    } else if (
      f.sketchId !== undefined ||
      f.loops !== undefined ||
      (f.reverse !== undefined && f.kind !== 'draft') ||
      (f.through !== undefined && f.kind !== 'mountPost' && f.kind !== 'drill' && f.kind !== 'shell')
    )
      throw Error(f.name + ' 不支持拉伸参数')
    if (isPattern(f.kind)) {
      if (f.pattern !== undefined) {
        const a = f.pattern
        if (
          !a ||
          f.sourceId !== undefined ||
          f.needsSource ||
          !Array.isArray(a.sources) ||
          !a.sources.length ||
          a.sources.length > 16 ||
          new Set(a.sources).size !== a.sources.length
        )
          throw Error('请选择 1 至 16 个不同的阵列源')
        a.sources.forEach((id) => link(id, '阵列源', canCopy))
        if (a.guide !== undefined) {
          if (!a.guide || f.kind === 'mirror') throw Error('阵列方向引用无效')
          link(
            a.guide.sketch,
            '阵列方向草图',
            (p) =>
              !!p.sketch?.curves.some((c) => c.id === a.guide!.line && c.type === 'line' && c.construction),
          )
        }
        if (a.plane !== undefined) {
          if (f.kind !== 'mirror') throw Error('镜像面仅用于镜像')
          link(a.plane, '镜像基准面', (p) => p.kind === 'plane')
        }
        const b = a.second
        if (
          b !== undefined &&
          (!b ||
            f.kind !== 'linear' ||
            ![0, 1, 2].includes(b.axis) ||
            !Number.isInteger(b.count) ||
            b.count < 2 ||
            b.count > 32 ||
            !(b.step > 0 && b.step <= 1000))
        )
          throw Error('第二阵列方向的参数无效')
        const n = f.kind === 'mirror' ? 2 : (b?.count ?? 1) * f.p.count
        if (
          !Number.isFinite(n) ||
          n > 128 ||
          (a.skip !== undefined &&
            (!Array.isArray(a.skip) ||
              new Set(a.skip).size !== a.skip.length ||
              a.skip.length >= n - 1 ||
              !a.skip.every((i) => Number.isInteger(i) && i >= 2 && i <= n)))
        )
          throw Error('阵列跳过列表无效，须保留一个副本且不超过 128 个位置')
      } else if (f.needsSource && f.sourceId === undefined) blocked.set(f.id, '请重新选择源特征')
      else link(f.sourceId, '源特征', canCopy)
    } else if (f.sourceId !== undefined || f.needsSource || f.pattern !== undefined)
      throw Error(f.name + ' 不支持源特征')
    if (f.face !== undefined) {
      if (
        (f.kind !== 'sketch' && f.kind !== 'drill' && f.kind !== 'shell' && f.kind !== 'draft') ||
        f.planeId !== undefined ||
        !f.face ||
        ![1, -1].includes(f.face.sign) ||
        (f.face.anchor !== undefined && !validAnchor(f.face.anchor, 3)) ||
        (f.face.frameAxis !== undefined && (!f.face.surface || ![0, 1].includes(f.face.frameAxis))) ||
        (f.face.surface !== undefined &&
          (typeof f.face.surface !== 'string' ||
            !/^(p\d+|n-?\d+,-?\d+,-?\d+)$/.test(f.face.surface) ||
            f.face.sign !== 1 ||
            !['sketch', 'drill'].includes(f.kind)))
      )
        throw Error(f.name + ' 的实体面引用无效')
      if (f.kind === 'sketch' && !previous.has(f.face.owner) && !fs.some((p) => p.id === f.face!.owner))
        missing ??= new ProjectionFailure(f.id, f.name + ' 的支撑面所属特征已不存在，请重选支撑面', 'face')
      else
        link(f.face.owner, '支撑面特征', (p) =>
          f.face!.surface
            ? !['sketch', 'plane'].includes(p.kind)
            : f.kind === 'shell' || f.kind === 'draft'
              ? ['box', 'circle', 'profileBoss'].includes(p.kind)
              : canHost(p) || p.kind === 'shell',
        )
      // Keep the reference and the user's suppression state intact. Only
      // features attached to the missing floor and their children go dormant.
      const host = previous.get(f.face.owner)!
      if (host?.kind === 'shell' && host.through)
        blocked.set(f.id, host.name + ' 为双端开口，内底面已停用。切回单端开口可恢复。')
    }
    const projected = new Set<string>()
    for (const c of f.sketch?.curves ?? []) {
      if (c.sourceEdge === undefined) continue
      const ref = c.sourceEdge
      validateEdge(ref)
      const key = edgeKey(ref)
      if (c.type !== edgeCurve(ref) || projected.has(key))
        throw Error('投影引用重复或与图元类型不符')
      projected.add(key)
      if (!previous.has(ref.owner) && !fs.some((v) => v.id === ref.owner)) {
        // Validate the remaining references before exposing the candidate to the editor.
        missing ??= new ProjectionFailure(f.id, f.name + ' 的投影源边所属特征 #' + ref.owner + ' 已不存在')
        continue
      }
      if (ref.arc) {
        const cap = ref.arc.cap
        link(ref.owner, '投影源曲面', (p) => p.kind !== 'sketch' && p.kind !== 'plane')
        if (!previous.has(cap) && !fs.some((v) => v.id === cap))
          missing ??= new ProjectionFailure(f.id, f.name + ' 的投影相邻面已不存在，请重选源边')
        else link(cap, '投影相邻面', (p) => p.kind !== 'sketch' && p.kind !== 'plane')
      } else if (ref.segment) {
        for (const id of new Set(ref.segment.map((key) => Number(key.split('/')[0])))) {
          if (!previous.has(id) && !fs.some((v) => v.id === id))
            missing ??= new ProjectionFailure(f.id, f.name + ' 的投影相邻面已不存在，请重选源边')
          else link(id, '投影相邻面', (p) => p.kind !== 'sketch' && p.kind !== 'plane')
        }
      } else if (ref.hole)
        link(ref.owner, '投影源孔', (p) =>
          ref.hole!.member === 0 ? p.kind === 'drill' : p.kind === 'mountPost',
        )
      else if (!ids.includes(ref.owner)) link(ref.owner, '投影源边', canHost)
    }
    if (f.planeId !== undefined) {
      if (f.kind === 'plane' || !('plane' in f.p)) throw Error(f.name + ' 不支持草图平面引用')
      link(f.planeId, '基准面', (parent) => parent.kind === 'plane')
    }
    for (const kind of templateParents[f.kind] ?? []) {
      const parentId = first.get(kind)
      if (parentId !== undefined) ids.push(parentId)
      else if (f.kind === 'holes') throw Error(f.name + ' 缺少底座')
    }
    const inactive = ids.filter((id) => disabled.has(id))
    if (inactive.length)
      blocked.set(f.id, '依赖已停用：' + inactive.map((id) => previous.get(id)!.name).join('、'))
    if (f.off || blocked.has(f.id)) disabled.add(f.id)
    parents.set(f.id, ids)
    previous.set(f.id, f)
    if (!first.has(f.kind)) first.set(f.kind, f.id)
  }
  if (missing) throw missing
  function children(id: number) {
    const affected = new Set([id])
    return fs.filter((f) => {
      if (!parents.get(f.id)!.some((p) => affected.has(p))) return false
      affected.add(f.id)
      return true
    })
  }
  return { parents, children, blocked, disabled }
}

export function placement(f: Feature, fs: Feature[]) {
  const parent = fs.find((p) => p.id === f.planeId)?.p
  const p = parent ?? f.p
  return {
    plane: p.plane,
    offset: (parent?.offset ?? 0) + (f.p.offset ?? 0),
    basis: planeFrame(p.plane, p.tilt, p.azimuth),
  }
}

export function removeBranch(part: Part, id: number): Part {
  const ids = new Set([
    id,
    ...dependencies(part.features)
      .children(id)
      .map((f) => f.id),
  ])
  return pruneParameterTargets({
    ...part,
    nextId: nextFeatureId(part),
    features: part.features.filter((f) => !ids.has(f.id)),
  })
}

export function validatePart(part: Part) {
  if (!part || part.schemaVersion !== 2 || part.unit !== 'mm') throw Error('工程版本或单位不受支持')
  if (
    typeof part.name !== 'string' ||
    !part.name.trim() ||
    !Number.isInteger(part.material) ||
    !materials[part.material] ||
    !Array.isArray(part.features)
  )
    throw Error('工程信息不完整')
  if (part.features.length > limit) throw Error('单个工程最多支持 ' + limit + ' 个特征')
  validateDesignTable(part.designTable)
  validateDrawing(part.drawing)
  validateStudio(part.appearance)
  validateMeshCopy(part.meshCopy)
  if (part.nativeSource !== undefined) validateNativeSource(part.nativeSource)
  if (
    part.bodyOptions !== undefined &&
    (!part.bodyOptions ||
      typeof part.bodyOptions !== 'object' ||
      Array.isArray(part.bodyOptions) ||
      !Object.entries(part.bodyOptions).every(
        ([key, value]) =>
          /^\d+$/.test(key) &&
          value &&
          typeof value.name === 'string' &&
          value.name.trim() &&
          value.name.length <= 64 &&
          (value.hidden === undefined || typeof value.hidden === 'boolean'),
      ))
  )
    throw Error('实体名称或可见性无效')
  part = resolveParameters(part)
  const ids = new Set<number>()
  for (const f of part.features) {
    if (
      !f ||
      !Number.isInteger(f.id) ||
      f.id < 1 ||
      f.id > 2147483647 ||
      ids.has(f.id) ||
      typeof f.name !== 'string' ||
      !f.name.trim() ||
      typeof f.kind !== 'string' ||
      !f.p ||
      typeof f.p !== 'object' ||
      Array.isArray(f.p)
    )
      throw Error('特征编号或数据无效')
    ids.add(f.id)
    if (f.kind === 'stepBase') {
      if (f !== part.features[0] && !f.newBody) throw Error('STEP 基体须为第一个特征，其他导入件须为独立实体')
      if (part.features.slice(0, part.features.indexOf(f)).some((p) => p.kind !== 'stepBase'))
        throw Error('STEP 独立实体必须位于历史起点')
      validateBody(f.imported!)
    } else if (f.imported !== undefined) throw Error('仅导入基体可以保存 STEP 数据')
    if (f.kind === 'sketch') validateSketch(f.sketch!)
    else if (f.sketch !== undefined) throw Error('草图必须独立保存')
    if (
      f.loops !== undefined &&
      (!Array.isArray(f.loops) ||
        !f.loops.length ||
        !f.loops.every((id) => Number.isInteger(id) && id > 0) ||
        new Set(f.loops).size !== f.loops.length)
    )
      throw Error('请至少选择一个闭环')
    if (
      (f.reverse !== undefined && typeof f.reverse !== 'boolean') ||
      (f.through !== undefined &&
        (!['profileCut', 'mountPost', 'drill', 'loftCut', 'shell'].includes(f.kind) ||
          typeof f.through !== 'boolean'))
    )
      throw Error('拉伸方向无效')
    if (
      (f.off !== undefined && typeof f.off !== 'boolean') ||
      (f.needsSource !== undefined && (f.needsSource !== true || f.sourceId !== undefined))
    )
      throw Error(f.name + ' 状态无效')
    const template =
      f.kind === 'mountPost' && Object.hasOwn(f.p, 'form')
        ? { ...defaults.mountPost, form: 1, head: 0, recess: 0 }
        : f.kind === 'shell' && Object.hasOwn(f.p, 'bottom')
          ? { ...defaults.shell, bottom: 0 }
          : f.kind === 'plane' && Object.hasOwn(f.p, 'tilt')
            ? { ...defaults.plane, tilt: 0, azimuth: 0 }
            : f.kind === 'cut' && Object.hasOwn(f.p, 'w')
              ? defaults.box
              : Object.hasOwn(defaults, f.kind)
                ? defaults[f.kind]
                : sample.features.find((s) => s.kind === f.kind)?.p
    if (
      !template ||
      Object.keys(template).length !== Object.keys(f.p).length ||
      Object.keys(template).some((k) => !Object.hasOwn(f.p, k))
    )
      throw Error(f.name + ' 参数不完整')
    const err = validate(f)
    if (err) throw Error(f.name + ' · ' + err)
    for (const k of ['axis', 'plane'])
      if (k in f.p && ![0, 1, 2].includes(f.p[k])) throw Error(f.name + ' 方向无效')
  }
  if (
    part.nextId !== undefined &&
    (!Number.isInteger(part.nextId) || part.nextId < 1 || part.nextId > 2147483648)
  )
    throw Error('特征序号无效')
  return dependencies(part.features)
}

// v1 recorded a numeric plane offset, never a reference. Preserve that placement.
export function decode(data: string) {
  const result = parseForRebuild(data)
  validatePart(result.part)
  return { ...result, part: resolveParameters(result.part) }
}
// Explicit file import must run build() on this candidate before publishing it.
// Only that path can offer an interactive fix for missing source geometry.
export function parseForRebuild(data: string): { part: Part; notice: string } {
  const raw = JSON.parse(data)
  if (!raw || !Array.isArray(raw.features)) throw Error('工程格式无效')
  if (raw.schemaVersion === 2) {
    return { part: raw, notice: '' }
  }
  if (raw.schemaVersion !== undefined && raw.schemaVersion !== 1) throw Error('不支持该工程版本')
  if (raw.unit !== undefined && raw.unit !== 'mm') throw Error('工程单位不受支持')
  let last: Feature | undefined
  let ambiguous = false,
    priorId = 0
  const features: Feature[] = raw.features.map((f: Feature) => {
    // A gap after the last known operand may represent a deleted source.
    if (f.id !== priorId + 1) ambiguous = true
    priorId = f.id
    const migrated: Feature = { id: f.id, name: f.name, kind: f.kind, p: f.p, off: f.off }
    if (isPattern(f.kind)) {
      if (!last || last.off || last.needsSource || ambiguous) migrated.needsSource = true
      else migrated.sourceId = last.id
    }
    if (canCopy(f)) {
      last = migrated
      ambiguous = false
    }
    return migrated
  })
  const part: Part = { schemaVersion: 2, unit: 'mm', name: raw.name, features, material: raw.material }
  const pending = features.filter((f) => f.needsSource).length
  return {
    part,
    notice: pending
      ? '已迁移旧工程，' + pending + ' 个阵列或镜像待指定源特征'
      : '已迁移旧工程，原偏移量保持固定',
  }
}
export function encode(part: Part) {
  validatePart(part)
  return JSON.stringify(resolveParameters(part))
}

export function reorderFeature(part: Part, id: number, slot: number) {
  const from = part.features.findIndex((f) => f.id === id)
  if (from < 0 || !Number.isInteger(slot) || slot < 0 || slot > part.features.length)
    throw Error('特征位置无效')
  if (slot === from || slot === from + 1) return part
  const features = part.features.slice()
  const [moved] = features.splice(from, 1)
  features.splice(slot > from ? slot - 1 : slot, 0, moved)
  const previous = dependencies(part.features).parents
  const order = new Map(features.map((f, i) => [f.id, i]))
  for (const f of features)
    for (const parent of previous.get(f.id) ?? [])
      if (order.get(parent)! >= order.get(f.id)!)
        throw Error(
          '无法重排 · ' +
            f.name +
            ' 必须位于「' +
            part.features.find((p) => p.id === parent)!.name +
            '」之后',
        )
  const candidate = { ...part, features }
  validatePart(candidate)
  return candidate
}

// A rollback position is transient. The suffix stays in the full document,
// including during autosave, undo and the assignment of new feature IDs.
export function historyPrefix(full: Part, position: number): Part {
  if (position >= full.features.length) return full
  return {
    ...pruneParameterTargets({
      ...full,
      nextId: nextFeatureId(full),
      features: full.features.slice(0, position),
    }),
    designTable: full.designTable,
  }
}
export function joinHistory(full: Part, position: number, edited: Part): Part {
  const result = { ...edited, features: [...edited.features, ...full.features.slice(position)] }
  if (full.parameters && edited.parameters) {
    const suffix = new Set(full.features.slice(position).map((f) => f.id))
    result.parameters = {
      ...edited.parameters,
      bindings: [
        ...edited.parameters.bindings,
        ...full.parameters.bindings.filter((b) => suffix.has(b.feature)),
      ],
    }
  }
  validatePart(result)
  return result
}
