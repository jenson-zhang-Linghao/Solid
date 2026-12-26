import type { Pt } from './sketch'
import { triangulateShape } from './surfaceMesh'
import type { XYZ } from './advancedSpec'
import { sub, cross } from './assemblyMath'

export type OpenMesh = { points: XYZ[]; triangles: number[] }
export type ClosedMesh = { numProp: 3; vertProperties: Float32Array; triVerts: Uint32Array }
export const meshData = (points: XYZ[], triangles: number[]): ClosedMesh => ({
  numProp: 3,
  vertProperties: new Float32Array(points.flat()),
  triVerts: new Uint32Array(triangles),
})
export const length3 = (v: XYZ) => Math.hypot(...v)
export const mix3 = (a: XYZ, b: XYZ, t: number): XYZ => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
]
export const normalOf = (a: XYZ, b: XYZ, c: XYZ) => cross(sub(b, a), sub(c, a))

export function segmentsTouch(a: Pt, b: Pt, c: Pt, d: Pt) {
  const cross = (a: Pt, b: Pt, c: Pt) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
  const tolerance = 1e-8
  if (
    [0, 1].some(
      (k) =>
        Math.max(Math.min(a[k], b[k]), Math.min(c[k], d[k])) >
        Math.min(Math.max(a[k], b[k]), Math.max(c[k], d[k])) + tolerance,
    )
  )
    return false
  const sign = (n: number) => (Math.abs(n) < tolerance ? 0 : Math.sign(n))
  return sign(cross(a, b, c)) * sign(cross(a, b, d)) <= 0 && sign(cross(c, d, a)) * sign(cross(c, d, b)) <= 0
}

export function simplePolygon(points: Pt[], name: string) {
  // Adjacent segments share a vertex. Other contact folds the boundary.
  for (let i = 0; i < points.length; i++) {
    const a = points[i],
      b = points[(i + 1) % points.length]
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 1e-7) throw Error(name + ' · 存在重复轮廓点')
    for (let j = i + 2; j < points.length; j++) {
      if (i === 0 && j === points.length - 1) continue
      const c = points[j],
        d = points[(j + 1) % points.length]
      if (segmentsTouch(a, b, c, d)) throw Error(name + ' · 截面自交，请调整折弯方向、长度或半径')
    }
  }
}

export function prismMesh(profile: Pt[], a: XYZ[], b: XYZ[]) {
  const count = profile.length,
    triangles: number[] = []
  for (let i = 0; i < count; i++) {
    const j = (i + 1) % count
    triangles.push(i, j, j + count, i, j + count, i + count)
  }
  for (const [i, j, k] of triangulateShape(profile)) triangles.push(k, j, i, i + count, j + count, k + count)
  return meshData([...a, ...b], triangles)
}
