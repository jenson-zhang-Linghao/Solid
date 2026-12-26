import { segmentsTouch, simplePolygon } from './manufacturingMesh'
import type { Feature } from './project'
import type { Pt } from './sketch'

type Capsule = { kind: 'capsule'; a: Pt; b: Pt; r: number; angle: number }
type Polygon = { kind: 'polygon'; points: Pt[] }
export type SheetOpening = (Capsule | Polygon) & { id: number; name: string }
export type FlatCut = { id: number; name: string; vertices: { point: Pt; bulge?: number }[] }

const epsilon = 1e-5
const plus = ([x, y]: Pt, [u, v]: Pt): Pt => [x + u, y + v]
const pointAt = ([x, y]: Pt, r: number, t: number): Pt => [x + r * Math.cos(t), y + r * Math.sin(t)]
const edges = (points: Pt[]) => points.map((a, i) => [a, points[(i + 1) % points.length]] as [Pt, Pt])

export function opening(feature: Feature): SheetOpening {
  const { id, name, kind, p } = feature
  if (kind === 'sheetCut') {
    const points = feature.sheetContour!
    const area = edges(points).reduce((sum, [[x, y], [u, v]]) => sum + x * v - y * u, 0) / 2
    for (const [i, [a, b]] of edges(points).entries()) {
      const c = points[(i + 2) % points.length]
      const u: Pt = [a[0] - b[0], a[1] - b[1]],
        v: Pt = [c[0] - b[0], c[1] - b[1]]
      if (Math.abs(u[0] * v[1] - u[1] * v[0]) < 1e-8 && u[0] * v[0] + u[1] * v[1] >= 0)
        throw Error(name + ' · 闭合切口有重复点或相邻边折返')
    }
    try {
      simplePolygon(points, name)
    } catch {
      throw Error(name + ' · 闭合切口自交或含重复点')
    }
    if (Math.abs(area) <= epsilon) throw Error(name + ' · 闭合切口面积不足')
    return { id, name, kind: 'polygon', points }
  }
  const angle = ((p.clock ?? 0) * Math.PI) / 180
  const half = kind === 'sheetSlot' ? (p.length - p.diameter) / 2 : 0
  const a = pointAt([0, 0], -half, angle),
    b = pointAt([0, 0], half, angle)
  return { id, name, kind: 'capsule', a, b, r: p.diameter / 2, angle }
}

export function translateOpening(shape: SheetOpening, center: Pt): SheetOpening {
  return shape.kind === 'polygon'
    ? { ...shape, points: shape.points.map((p) => plus(p, center)) }
    : { ...shape, a: plus(shape.a, center), b: plus(shape.b, center) }
}
export function openingBounds(shape: SheetOpening) {
  if (shape.kind === 'capsule') {
    const { a, b, r } = shape
    return [
      Math.min(a[0], b[0]) - r,
      Math.min(a[1], b[1]) - r,
      Math.max(a[0], b[0]) + r,
      Math.max(a[1], b[1]) + r,
    ]
  }
  const xs = shape.points.map(([x]) => x),
    ys = shape.points.map(([, y]) => y)
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
}
function pointDistance(p: Pt, a: Pt, b: Pt) {
  const x = b[0] - a[0],
    y = b[1] - a[1]
  const length = x * x + y * y
  const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * x + (p[1] - a[1]) * y) / length))
  return Math.hypot(p[0] - a[0] - t * x, p[1] - a[1] - t * y)
}
function distance(a: Pt, b: Pt, c: Pt, d: Pt) {
  return segmentsTouch(a, b, c, d)
    ? 0
    : Math.min(pointDistance(a, c, d), pointDistance(b, c, d), pointDistance(c, a, b), pointDistance(d, a, b))
}
function inside([x, y]: Pt, polygon: Pt[]) {
  return edges(polygon).reduce(
    (hit, [[a, b], [c, d]]) => (b > y !== d > y && x < a + ((c - a) * (y - b)) / (d - b) ? !hit : hit),
    false,
  )
}
export function openingsTouch(x: SheetOpening, y: SheetOpening): boolean {
  const a = openingBounds(x),
    b = openingBounds(y)
  if (a[2] < b[0] - epsilon || b[2] < a[0] - epsilon || a[3] < b[1] - epsilon || b[3] < a[1] - epsilon)
    return false
  if (x.kind === 'capsule' && y.kind === 'capsule') return distance(x.a, x.b, y.a, y.b) <= x.r + y.r + epsilon
  if (x.kind === 'capsule' && y.kind === 'polygon')
    return (
      inside(x.a, y.points) || edges(y.points).some(([p, q]) => distance(x.a, x.b, p, q) <= x.r + epsilon)
    )
  if (x.kind === 'polygon' && y.kind === 'polygon')
    return (
      inside(x.points[0], y.points) ||
      inside(y.points[0], x.points) ||
      edges(x.points).some(([p, q]) => edges(y.points).some(([u, v]) => distance(p, q, u, v) <= epsilon))
    )
  return openingsTouch(y, x)
}

export function openingPolygon(shape: SheetOpening): Pt[] {
  if (shape.kind === 'polygon') return shape.points
  const { a, b, angle, r } = shape
  return [b, a].flatMap((center, i) =>
    Array.from({ length: 129 }, (_, j) => pointAt(center, r, angle + (i - 0.5 + j / 128) * Math.PI)),
  )
}
export function flatCut(shape: SheetOpening): FlatCut {
  if (shape.kind === 'polygon')
    return { id: shape.id, name: shape.name, vertices: shape.points.map((point) => ({ point })) }
  const { a, b, angle, r } = shape
  return {
    id: shape.id,
    name: shape.name,
    vertices: [a, b, b, a].map((p, i) => ({
      point: pointAt(p, r, angle + ((i < 2 ? -1 : 1) * Math.PI) / 2),
      bulge: i % 2 === 1 ? 1 : undefined,
    })),
  }
}
