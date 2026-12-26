import type { Pose, Vec } from './assembly'
import { dot, fromView, pointAt, rotate } from './assemblyMath'
import type { DrawingDimension, DrawingEdgeRef, Orthographic } from './drawing'
import { edgeName } from './finishing'
import { planeFrame, projectPoint, toView } from './frame'
import type { Shape } from './model'
import type { Part } from './project'
import { circlePoint } from './rotary'
import type { Pt } from './sketch'
import { topology, type Edge } from './topology'

export const dimensionNames = { linear: '线性', angle: '角度', radius: '半径' } as const
export const drawingViews = ['front', 'top', 'right'] as const

type Source = { part: Part; shape: Shape; instance?: number; path?: string; pose?: Pose }
type Line = { kind: 'line'; points: [Pt, Pt] }
type Circle = { kind: 'circle'; center: Pt; radius: number; tip?: Pt }
export type DimensionTarget = { ref: DrawingEdgeRef; label: string } & (Line | Circle)

const frames = { front: planeFrame(0), top: planeFrame(1), right: planeFrame(2) }
export const refOption = ({ edge, instance }: DrawingEdgeRef) =>
  instance === undefined ? edge : instance + ':' + edge
const projectableCache = new WeakMap<Shape, ReturnType<typeof topology>['projectable']>()

export function dimensionsFor(sources: Source[]) {
  const choices = { front: [], top: [], right: [] } as Record<Orthographic, DimensionTarget[]>
  const indexes = new Map(
    sources.map((source) => {
      let edges = projectableCache.get(source.shape)
      if (!edges) {
        edges = topology(source.shape).projectable
        projectableCache.set(source.shape, edges)
      }
      return [
        source.instance,
        { source, edges, names: new Map(source.part.features.map((f) => [f.id, f.name])) },
      ]
    }),
  )
  function target(
    ref: DrawingEdgeRef,
    view: Orthographic,
    edge: Edge,
    source: Source,
    names: Map<number, string>,
  ): DimensionTarget | undefined {
    const { pose, path, shape } = source
    const frame = frames[view]
    const paper = (p: Vec) => projectPoint(frame, pose ? toView(pointAt(pose, fromView(p))) : p)
    const fullRef = edge.arc && !edge.ref?.arc ? undefined : edge.ref
    const hole = edge.holeRim
    const owner =
      fullRef?.owner ??
      hole?.ref.owner ??
      edge.arc?.surface.owner ??
      Number(/^segment:(\d+)\//.exec(ref.edge)?.[1])
    if (!Number.isSafeInteger(owner)) return
    const name = fullRef ? edgeName(fullRef) : edge.ends ? '直边片段' : '圆弧'
    const label = [path, names.get(owner) ?? '#' + owner, name].filter(Boolean).join(' · ')
    if (edge.ends) {
      const points = edge.ends.map(paper) as [Pt, Pt]
      if (Math.hypot(points[1][0] - points[0][0], points[1][1] - points[0][1]) < 1e-5) return
      return { ref, label, kind: 'line', points }
    }
    let radius: number, center: Vec, axis: Vec
    if (edge.arc) {
      const arc = edge.arc
      radius = arc.radius
      center = arc.center
      axis = arc.normal
    } else if (hole || fullRef?.b === 0) {
      const index = Math.abs((hole?.ref ?? fullRef!).a) - 1
      axis = [0, 0, 0]
      axis[index] = 1
      if (hole) ({ radius, center } = hole)
      else {
        const bound = shape.bounds?.[owner]
        if (!bound) return
        const [lo, hi] = bound
        center = lo.map((n, i) => (i === index ? (fullRef!.a > 0 ? hi[i] : n) : (n + hi[i]) / 2)) as Vec
        const u = (index + 1) % 3
        radius = (hi[u] - lo[u]) / 2
      }
    } else return
    const normal = fromView(axis)
    if (Math.abs(dot(frame.n, pose ? rotate(pose.rotation, normal) : normal)) < 1 - 1e-8) return
    const tip =
      edge.arc && edge.arc.sweep < 2 * Math.PI - 1e-5 ? paper(circlePoint(edge.arc, 0.5)) : undefined
    return {
      ref,
      label: label + ' · R' + +radius.toFixed(4),
      kind: 'circle',
      center: paper(center),
      radius,
      tip,
    }
  }
  for (const { source, edges, names } of indexes.values()) {
    for (const [edge, geometry] of edges) {
      const ref = { edge, instance: source.instance }
      for (const view of drawingViews) {
        const choice = target(ref, view, geometry, source, names)
        if (choice) choices[view].push(choice)
      }
    }
  }
  return {
    choices,
    resolve(ref: DrawingEdgeRef, view: Orthographic) {
      const entry = indexes.get(ref.instance)
      const edge = entry?.edges.get(ref.edge)
      return entry && edge ? target(ref, view, edge, entry.source, entry.names) : undefined
    },
  }
}

export type DimensionTargets = ReturnType<typeof dimensionsFor>
export type DimensionGeometry =
  | { kind: 'linear'; points: [Pt, Pt]; value: number }
  | { kind: 'angle'; center: Pt; start: Pt; finish: Pt; sweep: number; value: number }
  | { kind: 'radius'; circle: Circle; value: number }

const delta = (a: Pt, b: Pt): Pt => [a[0] - b[0], a[1] - b[1]]
const det = (a: Pt, b: Pt) => a[0] * b[1] - a[1] * b[0]
export function resolveDimension(
  a: DrawingDimension,
  targets?: DimensionTargets,
): { geometry: DimensionGeometry; issue?: never } | { geometry?: never; issue: string } {
  const first = targets?.resolve(a.a, a.view)
  if (a.kind === 'radius')
    return first?.kind === 'circle'
      ? { geometry: { kind: 'radius', circle: first, value: first.radius } }
      : { issue: '引用 A 已失联，请重选圆边。' }
  const second = targets?.resolve(a.b, a.view)
  const lost = [first?.kind === 'line' ? '' : 'A', second?.kind === 'line' ? '' : 'B'].filter(Boolean)
  if (first?.kind !== 'line' || second?.kind !== 'line')
    return { issue: '引用 ' + lost.join('、') + ' 已失联，请重选直边。' }
  if (a.kind === 'linear') {
    const points: [Pt, Pt] = [first.points[a.ends[0]], second.points[a.ends[1]]]
    const value = Math.hypot(...delta(points[1], points[0]))
    return value > 1e-5
      ? { geometry: { kind: 'linear', points, value } }
      : { issue: '投影端点重合，请重选端点。' }
  }
  const [p, q] = first.points,
    [r, s] = second.points
  const u = delta(q, p),
    v = delta(s, r)
  const lu = Math.hypot(...u),
    lv = Math.hypot(...v)
  const cross = det(u, v)
  if (Math.abs(cross) / (lu * lv) < 1e-6) return { issue: '投影直边平行，请重选其中一条。' }
  const t = det(delta(r, p), v) / cross
  const k = det(delta(r, p), u) / cross
  const center: Pt = [p[0] + t * u[0], p[1] + t * u[1]]
  const start = u.map((n) => (n / lu) * (t <= 0.5 ? 1 : -1)) as Pt
  let finish = v.map((n) => (n / lv) * (k <= 0.5 ? 1 : -1)) as Pt
  const cosine = start[0] * finish[0] + start[1] * finish[1]
  if (cosine < -1e-12 !== a.supplementary) finish = [-finish[0], -finish[1]]
  const sweep = Math.atan2(det(start, finish), start[0] * finish[0] + start[1] * finish[1])
  return {
    geometry: { kind: 'angle', center, start, finish, sweep, value: (Math.abs(sweep) * 180) / Math.PI },
  }
}
