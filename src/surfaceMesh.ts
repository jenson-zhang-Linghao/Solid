import { ShapeUtils, Vector2 } from 'three'
import type { Pt } from './sketch'

export function triangulateShape(outline: Pt[], inner: Pt[][] = []) {
  const points = [outline, ...inner].flat()
  const faces = ShapeUtils.triangulateShape(
    outline.map((p) => new Vector2(...p)),
    inner.map((ring) => ring.map((p) => new Vector2(...p))),
  )
  if (!faces.length) throw Error('截面无法三角化')
  const triangles = faces.map(([a, b, c]) => {
    const p = points[a],
      q = points[b],
      r = points[c]
    return (q[0] - p[0]) * (r[1] - p[1]) < (q[1] - p[1]) * (r[0] - p[0]) ? [a, c, b] : [a, b, c]
  })
  const used = new Set(triangles.flat())
  for (let i = 0; i < points.length; i++) {
    if (used.has(i)) continue
    const p = points[i]
    const at = triangles.findIndex((ids) =>
      ids.some((a, j) => onSegment(p, points[a], points[ids[(j + 1) % 3]])),
    )
    if (at < 0) throw Error('截面有无法保留的边界点')
    const ids = triangles[at]
    const j = ids.findIndex((a, j) => onSegment(p, points[a], points[ids[(j + 1) % 3]]))
    const [a, b, c] = [ids[j], ids[(j + 1) % 3], ids[(j + 2) % 3]]
    triangles.splice(at, 1, [a, i, c], [i, b, c])
  }
  return triangles
}
function onSegment([x, y]: Pt, a: Pt, b: Pt) {
  const u = b[0] - a[0],
    v = b[1] - a[1],
    dx = x - a[0],
    dy = y - a[1]
  const dot = u * dx + v * dy
  return dot > 1e-10 && dot < u * u + v * v - 1e-10 && Math.abs(u * dy - v * dx) <= Math.hypot(u, v) * 1e-7
}
