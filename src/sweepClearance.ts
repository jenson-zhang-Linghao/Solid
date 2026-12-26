import { at, delta, dot, eps, left, shift, tangent, tau, unit, type Segment } from './sweepGeometry'
import { dist, type Pt } from './sketch'

// A planar pipe projects to the strip bounded by the two normal offsets.
// Test the analytic lines and arcs, including flat end caps. Adjacent pieces
// may meet at their common endpoint, but may not overlap.
function offset(seg: Segment, d: number): Segment {
  const a = shift(seg.a, left(tangent(seg, 0)), d),
    b = shift(seg.b, left(tangent(seg, 1)), d)
  const arc = seg.arc
  return { a, b, arc: arc && { ...arc, r: arc.r - d * Math.sign(arc.sweep) } }
}
function contains(s: Segment, p: Pt) {
  if (dist(s.a, p) < eps || dist(s.b, p) < eps) return true
  if (s.arc) {
    const { o, r, sweep, start } = s.arc
    if (Math.abs(dist(p, o) - r) > eps) return false
    const a = Math.atan2(p[1] - o[1], p[0] - o[0])
    return ((a - start) * Math.sign(sweep) + 2 * tau) % tau <= Math.abs(sweep)
  }
  const u = tangent(s, 0),
    v = delta(p, s.a)
  return Math.abs(dot(v, left(u))) < eps && dot(v, u) >= 0 && dot(v, u) <= dist(s.a, s.b)
}
function crossings(s: Segment, t: Segment, adjacent: boolean): Pt[] {
  const a = s.arc,
    b = t.arc
  if (!a && !b) {
    const u = tangent(s, 0),
      normal = left(tangent(t, 0)),
      d = dot(u, normal)
    if (Math.abs(d) < 1e-10) return [s.a, s.b, t.a, t.b, at(s, 0.5), at(t, 0.5)]
    return adjacent ? [] : [shift(s.a, u, dot(delta(t.a, s.a), normal) / d)]
  }
  if (!a && b) return crossings(t, s, adjacent)
  if (a && b) {
    const d = dist(a.o, b.o)
    if (d < eps) return Math.abs(a.r - b.r) < eps ? [s.a, s.b, t.a, t.b, at(s, 0.5), at(t, 0.5)] : []
    if (adjacent || d > a.r + b.r + eps || d < Math.abs(a.r - b.r) - eps) return []
    const x = (a.r * a.r - b.r * b.r + d * d) / (2 * d),
      u = unit(delta(b.o, a.o))
    const center = shift(a.o, u, x),
      h = Math.sqrt(Math.max(0, a.r * a.r - x * x))
    return [shift(center, left(u), h), shift(center, left(u), -h)]
  }
  if (!a || adjacent) return []
  const u = tangent(t, 0),
    center = shift(t.a, u, dot(delta(a.o, t.a), u))
  const d = dist(a.o, center)
  if (d > a.r + eps) return []
  const h = Math.sqrt(Math.max(0, a.r * a.r - d * d))
  return [shift(center, u, h), shift(center, u, -h)]
}
export function checkStrip(parts: Segment[], closed: boolean, r: number) {
  const sides = [r, -r].flatMap((d) => parts.map((seg) => offset(seg, d)))
  const n = parts.length
  const adjacent = new Map<string, Pt[]>()
  const key = (i: number, j: number) => Math.min(i, j) + '/' + Math.max(i, j)
  const join = (i: number, j: number, p: Pt) => {
    adjacent.set(key(i, j), [...(adjacent.get(key(i, j)) ?? []), p])
  }
  for (let k of [0, n]) {
    for (let i = k; i < k + n - 1; i++) join(i, i + 1, sides[i].b)
    if (closed) join(k, k + n - 1, sides[k].a)
  }
  if (!closed) {
    for (const [i, end] of [
      [0, 'a'],
      [n - 1, 'b'],
    ] as const) {
      const a = sides[i][end],
        b = sides[i + n][end]
      join(i, sides.length, a)
      join(i + n, sides.length, b)
      sides.push({ a, b })
    }
  }
  for (const [i, s] of sides.entries())
    for (let j = 0; j < i; j++) {
      const t = sides[j],
        allowed = adjacent.get(key(i, j))
      // Caps are perpendicular, so their adjacent intersection must be checked too.
      const tangentJoin = !!allowed && i < 2 * n
      for (const p of crossings(s, t, tangentJoin)) {
        if (allowed?.some((q) => dist(q, p) < eps)) continue
        if (contains(s, p) && contains(t, p)) throw Error('扫描截面发生自交或接触，请减小外径或调整路径间距')
      }
    }
}
