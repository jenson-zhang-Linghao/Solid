import { edgeCurve, ProjectionFailure, type EdgeRef, type FaceRef } from './project'
import type { Shape } from './model'
import { edgeKey, edgeName, targetBounds } from './finishing'
import { planeAxis, surfaceKey } from './topology'
import { toView, planeFrame, projectPoint, type Frame } from './frame'
import { arcData, dist, drawCurve, ellipseAxes, round, solve, type Pt, type Sketch } from './sketch'
import type { Edge } from './topology'
import type { Vec3 } from 'manifold-3d'
import { circlePoint } from './rotary'

export type Reference = {
  pos: Float32Array
  edges: Edge[]
  names?: Map<number, string>
  bounds?: Shape['bounds']
  selectable?: Map<string, Edge>
}
export type LinkGeometry = { source?: EdgeRef } & (
  { type: 'line'; a: Pt; b: Pt } | { type: 'circle'; a: Pt; r: number } |
  { type: 'arc'; a: Pt; b: Pt; via: Pt }
)
type Conic = { a: Pt; b: Pt; via: Pt; source?: undefined }
export type Projected = LinkGeometry | (Conic & { type: 'ellipse' })
const clean = ([u, v]: Pt): Pt => [round(u), round(v)]
const near = (a: Pt, b: Pt) => dist(a, b) < 1e-5

// Use the same analytic endpoints for new links and rebuilds. Render vertices
// are float32 and cannot supply the exact coordinates of shared endpoints.
function sourceGeometry(ref: EdgeRef, basis: Frame, source: number[][]): LinkGeometry | undefined {
  const [lo, hi] = targetBounds(ref, source)
  if (ref.b) {
    const a = projectPoint(basis, lo),
      b = projectPoint(basis, hi)
    if (dist(a, b) < 0.001) return
    return { type: 'line', a, b, source: ref }
  }
  if (Math.abs(toView(basis.n)[Math.abs(ref.a) - 1]) < 1 - 1e-10) return
  const a = projectPoint(
    basis,
    lo.map((v, i) => (v + hi[i]) / 2),
  )
  const i = Math.abs(ref.a) % 3
  return { type: 'circle', a, r: (hi[i] - lo[i]) / 2, source: ref }
}

const subtract = (a: Vec3, b: Vec3) => a.map((v, i) => v - b[i]) as Vec3
const dot = (a: Vec3, b: Vec3) => a.reduce((sum, v, i) => sum + v * b[i], 0)
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
const unit = (a: Vec3) => a.map((v) => v / Math.hypot(...a)) as Vec3
function projectedCircle(edge: Edge, pos: Float32Array, basis: Frame): Projected | undefined {
  if (edge.segments.length < 8 || ![0, 2].includes(edge.corners.length)) return
  const vertex = (i: number): Vec3 => [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]]
  const vertices = [...new Set(edge.segments.flat())].map(vertex)
  const start = edge.corners.length ? vertex(edge.corners[0].index) : vertices[0]
  const offsets = vertices.map((p) => subtract(p, start))
  const far = offsets.reduce((a, b) => (Math.hypot(...b) > Math.hypot(...a) ? b : a))
  const u = unit(far)
  const via = offsets.reduce((a, b) => (Math.hypot(...cross(u, b)) > Math.hypot(...cross(u, a)) ? b : a))
  const n = cross(u, via)
  if (Math.hypot(...n) < 1e-4) return
  const v = unit(cross(unit(n), u))
  const { o, r } = arcData([0, 0], [Math.hypot(...far), 0], [dot(via, u), dot(via, v)])
  if (!(r >= 0.001 && r <= 10000)) return
  const limit = Math.max(1e-5, r * 2e-6)
  const normal = unit(n)
  if (
    offsets.some(
      (p) =>
        Math.abs(dot(p, normal)) > limit ||
        Math.abs(Math.hypot(dot(p, u) - o[0], dot(p, v) - o[1]) - r) > limit,
    )
  )
    return
  const alignment = Math.abs(dot(normal, toView(basis.n)))
  if (edge.corners.length) {
    if (alignment < 1 - 1e-8) return
    const end = vertex(edge.corners[1].index)
    const delta = unit(subtract(end, start))
    const inner = vertices.reduce((a, b) =>
      Math.hypot(...cross(delta, subtract(b, start))) > Math.hypot(...cross(delta, subtract(a, start)))
        ? b
        : a,
    )
    return {
      type: 'arc',
      a: projectPoint(basis, start),
      b: projectPoint(basis, end),
      via: projectPoint(basis, inner),
    }
  }
  if (alignment < 1e-5 || Math.abs(edge.length / (2 * Math.PI * r) - 1) > 0.002) return
  const origin = start.map((s, i) => s + u[i] * o[0] + v[i] * o[1])
  const a = projectPoint(basis, origin)
  if (alignment > 1 - 1e-8) return { type: 'circle', a, r }
  return {
    type: 'ellipse',
    a,
    b: projectPoint(
      basis,
      origin.map((x, i) => x + r * u[i]),
    ),
    via: projectPoint(
      basis,
      origin.map((x, i) => x + r * v[i]),
    ),
  }
}
function resolvedEdge(ref: EdgeRef, basis: Frame, bounds: Reference['bounds'], edge?: Edge) {
  if (ref.arc) {
    const arc = edge?.arc
    if (!arc || Math.abs(dot(arc.normal, toView(basis.n))) < 1 - 1e-8) return
    if (!ref.arc.open)
      return { type: 'circle', a: projectPoint(basis, arc.center), r: arc.radius, source: ref } as const
    const [a, via, b] = [0, 0.5, 1].map((t) => projectPoint(basis, circlePoint(arc, t)))
    return { type: 'arc', a, b, via, source: ref } as const
  }
  if (ref.segment) {
    if (!edge?.ends) return
    const axis = ref.anchor?.[0]
    const [first, last] = edge.ends
    const ends = axis !== undefined && first[axis] > last[axis] ? [last, first] : edge.ends
    const [a, b] = ends.map((point) => projectPoint(basis, point))
    if (dist(a, b) < 0.001) return
    return { type: 'line', a: clean(a), b: clean(b), source: ref } as const
  }
  if (ref.hole) {
    const rim = edge?.holeRim
    if (!rim || Math.abs(toView(basis.n)[Math.abs(ref.a) - 1]) < 1 - 1e-10) return
    return { type: 'circle', a: projectPoint(basis, rim.center), r: rim.radius, source: ref } as const
  }
  const source = bounds?.[ref.owner]
  return source && sourceGeometry(ref, basis, source)
}

// Test the complete connected edge, not individual mesh segments. Omit collapsed
// edges and non-circular projections from the editable set, but keep their ghost.
export function projectReference(reference: Reference, plane: number | Frame, face?: FaceRef, axis?: number) {
  const basis = typeof plane === 'number' ? planeFrame(plane) : plane
  const { pos, edges } = reference
  const point = (i: number) => projectPoint(basis, [pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]])
  const available = new Map<string, Projected>()
  const sources = new Map<string, (EdgeRef | undefined)[]>()
  function add(key: string, value: Projected, ref?: EdgeRef) {
    const refs = sources.get(key) ?? []
    refs.push(ref && reference.selectable && !reference.selectable.has(edgeKey(ref)) ? undefined : ref)
    sources.set(key, refs)
    available.set(key, value)
  }
  function conic(edge: Edge) {
    const projected = projectedCircle(edge, pos, basis)
    if (projected?.type === 'arc' || projected?.type === 'ellipse') {
      const key = [
        projected.type,
        ...clean(projected.a),
        ...clean(projected.b),
        ...clean(projected.via),
      ].join('/')
      add(key, projected)
    }
  }
  let path = ''
  for (const edge of edges) {
    const points: Pt[] = []
    let span = 0
    for (const [i, j] of edge.segments) {
      const a = point(i),
        b = point(j)
      path += 'M' + a + 'L' + b
      points.push(a, b)
      span += dist(a, b)
    }
    if (edge.ref?.arc) {
      const geometry = resolvedEdge(edge.ref, basis, reference.bounds, edge)
      if (geometry?.type === 'arc') {
        const ends = [clean(geometry.a).join(','), clean(geometry.b).join(',')].sort()
        add(['arc', ...ends, clean(geometry.via)].join('/'), geometry, edge.ref)
      } else if (geometry?.type === 'circle') {
        add('c' + clean(geometry.a) + '/' + round(geometry.r), geometry, edge.ref)
      } else conic(edge)
      continue
    }
    if (edge.corners.length === 2) {
      const ends = edge.corners.map((v) => v.index)
      if (edge.ref?.b && !edge.ref.segment) {
        const axis = 5 - Math.abs(edge.ref.a) - Math.abs(edge.ref.b)
        if (pos[3 * ends[0] + axis] > pos[3 * ends[1] + axis]) ends.reverse()
      }
      const [a, b] = ends.map(point)
      const length = dist(a, b)
      if (length < 0.001 || Math.abs(length - span) > 1e-5) {
        conic(edge)
        continue
      }
      if (
        points.some(
          ([u, v]) => Math.abs((u - a[0]) * (b[1] - a[1]) - (v - a[1]) * (b[0] - a[0])) > length * 1e-5,
        )
      ) {
        conic(edge)
        continue
      }
      add(
        'l' + [String(clean(a)), String(clean(b))].sort().join('/'),
        {
          type: 'line',
          a: clean(a),
          b: clean(b),
        },
        edge.ref,
      )
    } else if (!edge.corners.length && edge.segments.length >= 32) {
      if (edge.ref && !edge.ref.b && Math.abs(toView(basis.n)[Math.abs(edge.ref.a) - 1]) < 1 - 1e-10) {
        conic(edge)
        continue
      }
      const a = points[0]
      const b = points.reduce((best, p) => (dist(p, a) > dist(best, a) ? p : best), a)
      const area = (p: Pt) => Math.abs((p[0] - a[0]) * (b[1] - a[1]) - (p[1] - a[1]) * (b[0] - a[0]))
      const c = points.reduce((best, p) => (area(p) > area(best) ? p : best), a)
      if (area(c) < 1e-6) continue
      const { o, r } = arcData(a, b, c)
      if (r < 0.001 || Math.abs(span / (2 * Math.PI * r) - 1) > 0.002) {
        conic(edge)
        continue
      }
      const tolerance = Math.max(1e-5, r * 1e-6)
      if (points.some((p) => Math.abs(dist(p, o) - r) > tolerance)) {
        conic(edge)
        continue
      }
      add(
        'c' + clean(o) + '/' + round(r),
        { type: 'circle', a: clean(o), r: round(r) },
        edge.ref ?? edge.holeRim?.ref,
      )
    }
  }
  for (const key of available.keys()) {
    const refs = sources.get(key)!
    // On a face, front/back edges often project to identical pixels.
    // Only bind the one actually on that face. Never pick an arbitrary duplicate.
    const side = face && axis !== undefined ? face.sign * (planeAxis[axis] + 1) : undefined
    const choices = face
      ? refs.filter((r) => {
        if (r?.arc) {
          const key = reference.selectable?.get(edgeKey(r))?.capKey
          return key === surfaceKey(face, axis ?? 1)
        }
        return r?.segment
          ? r.segment.includes(surfaceKey(face, axis ?? 1).split('@')[0])
          : r?.owner === face.owner && (r.a === side || r.b === side)
      })
      : refs
    // Geometry is displayed even where multiple coincident edges prevent a link.
    const current = available.get(key)!
    if (current.source) available.set(key, { ...current, source: undefined })
    const ref = choices.length === 1 ? choices[0] : undefined
    if (!ref) continue
    const value =
      resolvedEdge(ref, basis, reference.bounds, reference.selectable?.get(edgeKey(ref))) ??
      (!ref.hole && !reference.bounds && (current.type === 'line' || current.type === 'circle')
        ? { ...current, source: ref }
        : undefined)
    if (value) available.set(key, value)
  }
  return { path, edges: [...available.values()] }
}

// All four complete outside edges on the support face, or one full outer rim.
// Other edges (including holes) are intentionally excluded.
export function outerProjection(edges: Projected[]) {
  const outer = edges.filter((e) => e.source && !e.source.hole && !e.source.arc)
  if (outer.length === 1 && outer[0].type === 'circle') return outer
  if (outer.length === 4 && outer.every((e) => e.type === 'line')) return outer
  return []
}

export function copyProjection(s: Sketch, edge: Projected, construction: boolean, linked = false) {
  if (linked && !edge.source) throw Error('此边无法唯一关联，请关闭“保持关联”以创建副本')
  if (edge.type === 'ellipse') {
    const {
      major,
      minor,
      direction: [x, y],
    } = ellipseAxes(edge.a, edge.b, edge.via)
    return drawCurve(
      s,
      'ellipse',
      [
        edge.a,
        [edge.a[0] + x * major, edge.a[1] + y * major],
        [edge.a[0] - y * minor, edge.a[1] + x * minor],
      ],
      construction,
    )
  }
  const same = s.curves.some((c) => {
    const a = s.points[c.a]
    if (edge.type === 'circle')
      return c.type === 'circle' && near(a, edge.a) && Math.abs(c.r! - edge.r) < 1e-5
    if (edge.type === 'arc') return c.type === 'arc' && near(s.points[c.via!], edge.via) &&
      ((near(a, edge.a) && near(s.points[c.b!], edge.b)) || (near(a, edge.b) && near(s.points[c.b!], edge.a)))
    if (c.type !== 'line') return false
    const b = s.points[c.b!]
    return (near(a, edge.a) && near(b, edge.b)) || (near(a, edge.b) && near(b, edge.a))
  })
  if (same) throw Error('这条边线已在草图中')
  const out =
    edge.type === 'line'
      ? drawCurve(s, 'line', [edge.a, edge.b], construction)
      : edge.type === 'arc'
        ? drawCurve(s, 'arc', [edge.a, edge.b, edge.via], construction)
        : drawCurve(s, 'disk', [edge.a, [edge.a[0] + edge.r, edge.a[1]]], construction)
  if (linked) {
    out.curves.at(-1)!.sourceEdge = edge.source
    // Auto-created horizontal/vertical constraints must not pin a changing projection.
    out.rules.length = s.rules.length
  }
  return out
}

// Resolve only complete, uniquely identified model edges against the prefix just
// before this sketch. Mesh vertex order is never part of a saved relationship.
export function resolveProjection(
  s: Sketch,
  basis: Frame,
  bounds: Record<number, [number[], number[]]>,
  edges: Map<string, Edge>,
) {
  const out = structuredClone(s)
  const fixed = new Set<number>()
  const place = (id: number, p: Pt) => {
    if (fixed.has(id) && !near(out.points[id], p)) throw Error('投影端点已分离，请解除关联')
    out.points[id] = p
    fixed.add(id)
  }
  const used = new Set<string>()
  const usedEdges = new Set<Edge>()
  for (const c of out.curves) {
    const ref = c.sourceEdge
    if (!ref) continue
    const key = edgeKey(ref)
    if (used.has(key)) throw Error('同一条源边不能重复关联')
    used.add(key)
    if (c.type !== edgeCurve(ref)) throw Error('请选择与草图图元类型相同的源边')
    const modelEdge = edges.get(key)
    if (!modelEdge) throw Error(edgeName(ref) + ' 已消失或分裂，请重选源边或解除关联')
    if (usedEdges.has(modelEdge)) throw Error('多条投影现已指向同一条边，请重选或解除关联')
    usedEdges.add(modelEdge)
    const edge = resolvedEdge(ref, basis, bounds, modelEdge)
    if (!edge) throw Error(ref.arc?.open
      ? '源圆弧投影不再是圆弧，请重选或解除关联'
      : ref.b ? '源直边投影退化为点，请先解除关联' : '源圆投影不再是整圆，请先解除关联')
    place(c.a, edge.a)
    if (edge.type === 'circle') c.r = edge.r
    else {
      place(c.b!, edge.b)
      if (edge.type === 'arc') place(c.via!, edge.via)
    }
  }
  return solve(out)
}

// The user can distinguish coincident front/back projections by owner and side.
// Resolve the candidates against this sketch's history prefix only.
export function sourceOptions(reference: Reference, basis: Frame, saved: EdgeRef[] = []) {
  const options = new Map<string, LinkGeometry & { source: EdgeRef }>()
  for (const [key, edge] of reference.selectable ?? []) {
    const ref = edge.ref ?? edge.holeRim?.ref
    if (!ref) continue
    const geometry = resolvedEdge(ref, basis, reference.bounds, edge)
    if (geometry) options.set(key, { ...geometry, source: ref })
  }
  for (const ref of saved) {
    const key = edgeKey(ref)
    if (options.has(key)) continue
    const edge = reference.selectable?.get(key)
    const geometry = edge && resolvedEdge(ref, basis, reference.bounds, edge)
    if (geometry) options.set(key, { ...geometry, source: ref })
  }
  return options
}

export function rebindProjection(
  s: Sketch,
  basis: Frame,
  reference: Reference,
  changes: Map<number, EdgeRef | null>,
) {
  const sketch = structuredClone(s)
  for (const [id, ref] of changes) {
    const c = sketch.curves.find((c) => c.id === id)
    if (!c?.sourceEdge) throw Error('找不到需要修复的投影图元')
    if (ref) c.sourceEdge = ref
    else delete c.sourceEdge
  }
  if (!sketch.curves.some((c) => c.sourceEdge)) return sketch
  if (!reference.bounds || !reference.selectable) throw Error('缺少投影源实体')
  return resolveProjection(sketch, basis, reference.bounds, reference.selectable)
}
export function previewError(id: number, e: unknown) {
  return {
    id,
    error: e instanceof Error ? e.message : '几何重建失败',
    repairId: e instanceof ProjectionFailure ? e.sketchId : undefined,
    repairReference: e instanceof ProjectionFailure ? e.reference : undefined,
  }
}
