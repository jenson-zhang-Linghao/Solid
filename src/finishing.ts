import type { Mat4, Vec2, Vec3 } from 'manifold-3d'
import type { EdgeRef } from './project'
import { add, cross, dot, fromView, mul, sub, unit } from './assemblyMath'
import { stationMesh } from './spatialFeatures'
import { circlePoint, radial, type RotaryArc } from './rotary'

// Signed, one-based viewport axes identify the two outer planes of an edge.
// A zero second axis denotes a complete circular rim on the first plane.
export { edgeKey } from './project'
export function edgeName(e: EdgeRef) {
  if (e.arc)
    return (e.arc.surface.kind === 'cone' ? '圆锥面' : '圆柱面') +
      (e.arc.side > 0 ? ' · 正向' : ' · 反向') +
      (e.arc.open ? '圆弧 ' + ((e.arc.angle ?? 0) * 180 / (Math.PI * 1e6)).toFixed(1) + '°' : '圆边') +
      (e.arc.station === undefined ? '' : ' · 轴向 ' + +(e.arc.station / 10000).toFixed(2) + '%') +
      (e.arc.surface.copy ? ' · ' + e.arc.surface.copy.map((v) => v / 1000).join(' / ') : '')
  if (e.segment) return '斜直边（' + e.segment.join(' / ') + '）'
  if (e.hole)
    return (
      (e.hole.member === 5 ? '单柱 · ' : e.hole.member ? '柱 ' + e.hole.member + ' · ' : '') +
      (e.hole.rim === 'entry' ? '孔口圆边' : '沉孔底部内圆边')
    )
  const side = (k: number) => (k > 0 ? '右上前' : '左下后')[Math.abs(k) - 1]
  return side(e.a) + (e.b ? ' · ' + side(e.b) + ' 直边' : '表面外圆边')
}
export const viewBounds = ([lo, hi]: number[][]) => [
  [lo[0], lo[2], -hi[1]],
  [hi[0], hi[2], -lo[1]],
]
export function targetBounds(ref: EdgeRef, bounds: number[][]) {
  const [lo, hi] = bounds.map((row) => row.slice())
  for (const k of [ref.a, ref.b]) {
    if (!k) continue
    const i = Math.abs(k) - 1
    lo[i] = hi[i] = k > 0 ? hi[i] : lo[i]
  }
  return [lo, hi]
}
export function finishTool(ref: EdgeRef, bounds: number[][], size: number, round: boolean) {
  const [lo, hi] = bounds
  const a = Math.abs(ref.a) - 1,
    b = Math.abs(ref.b) - 1
  const extent = (i: number) => hi[i] - lo[i]
  const rim = !ref.b
  const u = (a + 1) % 3,
    v = (a + 2) % 3
  const radius = extent(u) / 2
  if (size >= extent(a) || size >= (rim ? radius : extent(b))) throw Error('尺寸超过相邻面的可用范围')
  const [start] = targetBounds(ref, bounds)
  const span = rim ? 360 : extent(3 - a - b)
  const origin = rim ? start.map((s, i) => (i === a ? s : (lo[i] + hi[i]) / 2)) : start
  const dir = (k: number) => [1, 2, 3].map((i) => (i === Math.abs(k) ? Math.sign(k) : 0))
  const axes = rim ? [u + 1, v + 1, -ref.a] : [-ref.a, -ref.b, 4 - a - b]
  const kernel = ([x, y, z]: number[]): Vec3 => [x, -z, y]
  const matrix = [...axes.flatMap((k) => [...kernel(dir(k)), 0]), ...kernel(origin), 1] as Mat4
  const path: Vec2[] = [
    [0, 0],
    [size, 0],
  ]
  if (round)
    for (let i = 1; i < 32; i++) {
      const t = (i * Math.PI) / 64
      path.push([size * (1 - Math.sin(t)), size * (1 - Math.cos(t))])
    }
  path.push([0, size])
  if (rim) for (const point of path.reverse()) point[0] = radius - point[0]
  return { path, span, matrix, rim }
}

export type FinishResult = { ends: [Vec3, Vec3] } | {
  center: Vec3; radius: number; axis: Vec3; zero?: Vec3; arc?: [Vec3, Vec3, Vec3]; tolerance?: number
}
export function arcFinish(arc: RotaryArc, size: number, round: boolean) {
  const radialSign = arc.inward ? 1 : -1
  const axialSign = -arc.side
  const angle = Math.atan2(1, arc.surface.slope * axialSign * radialSign)
  const reach = round ? size / Math.tan(angle / 2) : size
  if (reach >= arc.surface.length || (!arc.inward && reach >= arc.radius))
    throw Error('尺寸超过圆弧相邻面的可用范围')
  const path = wedge(size, round, angle).map(([r, z]): Vec2 => [
    arc.radius + radialSign * r, axialSign * z,
  ])
  if (path.some(([r]) => r <= 0)) throw Error('尺寸超过圆弧相邻面的可用范围')
  const u = radial(arc.surface, arc.start)
  const matrix = [...fromView(u), 0, ...fromView(cross(arc.normal, u)), 0,
    ...fromView(arc.normal), 0, ...fromView(arc.center), 1] as Mat4
  const detail: FinishResult = { center: fromView(arc.center), radius: arc.radius, axis: fromView(arc.normal) }
  if (arc.sweep < 2 * Math.PI - 1e-6) {
    detail.arc = [fromView(circlePoint(arc, 0)), fromView(circlePoint(arc, 0.5)), fromView(circlePoint(arc, 1))]
    detail.tolerance = Math.max(1e-4, arc.radius * (1 - Math.cos(Math.PI / arc.surface.segments)) * 5)
  }
  return { path, matrix, detail, degrees: arc.sweep * 180 / Math.PI }
}
export function boreFinish(ref: EdgeRef, center: Vec3, radius: number, size: number, round: boolean) {
  const a = Math.abs(ref.a) - 1,
    u = (a + 1) % 3,
    v = (a + 2) % 3
  const basis = [u + 1, v + 1, -ref.a]
  const axis = (k: number) => fromView([1, 2, 3].map((i) => (i === Math.abs(k) ? Math.sign(k) : 0)) as Vec3)
  const matrix = [...basis.flatMap((k) => [...axis(k), 0]), ...fromView(center), 1] as Mat4
  return { path: wedge(size, round).map(([x, y]): Vec2 => [x + radius, y]), matrix }
}

function wedge(size: number, round: boolean, angle = Math.PI / 2, steps = 32): Vec2[] {
  const tangent = size / Math.tan(angle / 2)
  const span = Math.PI - angle
  const center: Vec2 = [tangent, size]
  const path: Vec2[] = [
    [0, 0],
    [round ? tangent : size, 0],
  ]
  if (round)
    for (let i = 1; i < steps; i++) {
      const t = -Math.PI / 2 - (span * i) / steps
      path.push([center[0] + size * Math.cos(t), center[1] + size * Math.sin(t)])
    }
  const reach = round ? tangent : size
  path.push([reach * Math.cos(angle), reach * Math.sin(angle)])
  return path
}

export function circularRound(radius: number, first: number, other: number, n: number, hole: boolean) {
  if (!hole && Math.max(first, other) >= radius) throw Error('周向圆角超过外圆半径')
  const points = Array.from({ length: n }, (_, i) => {
    const angle = (i * 2 * Math.PI) / n
    const size = first + ((other - first) * (1 - Math.cos(angle))) / 2
    const profile = wedge(size, true, Math.PI / 2, 20).map(([r, z]) => [radius + (hole ? r : -r), z])
    if (!hole) profile.reverse()
    return profile.map(([r, z]) => [r * Math.cos(angle), r * Math.sin(angle), z] as Vec3)
  })
  const triangles: number[] = []
  const width = points[0].length
  for (let i = 0; i < n; i++)
    for (let j = 0; j < width; j++) {
      const nextRing = (i + 1) % n,
        next = (j + 1) % width
      const a = i * width + j,
        b = nextRing * width + j,
        c = nextRing * width + next,
        d = i * width + next
      triangles.push(a, b, c, a, c, d)
    }
  return {
    numProp: 3 as const,
    vertProperties: new Float32Array(points.flat(2)),
    triVerts: new Uint32Array(triangles),
  }
}

export function straightFinish(
  ends: [Vec3, Vec3],
  normals: [Vec3, Vec3],
  first: number,
  last: number,
  round: boolean,
) {
  const [a, b] = ends,
    t = unit(sub(b, a))
  const ray = (n: Vec3, other: Vec3) => {
    const r = unit(cross(t, n))
    return mul(r, dot(r, other) < 0 ? 1 : -1)
  }
  let u = ray(normals[0], normals[1]),
    w = ray(normals[1], normals[0])
  if (dot(cross(u, w), t) < 0) [u, w] = [w, u]
  const theta = Math.acos(Math.max(-1, Math.min(1, dot(u, w))))
  if (theta < 0.02 || theta > Math.PI - 0.02) throw Error('相邻面接近平行')
  const v = cross(t, u),
    caps = [wedge(first, round, theta), wedge(last, round, theta)]
  // Overrun the nominal faces and both ends to avoid coplanar slivers on the
  // float32 mesh, while keeping the parametric edge endpoints for STEP.
  const outside = mul(add(u, w), -0.00003)
  return stationMesh(
    caps.map((cap, i) =>
      cap.map(([x, y]) =>
        add(add(ends[i], add(outside, mul(t, i ? 0.00015 : -0.00015))), add(mul(u, x), mul(v, y))),
      ),
    ),
    caps[0],
    caps[1],
  )
}
