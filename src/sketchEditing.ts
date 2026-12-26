import {
  arcData,
  contours,
  dist,
  drawCurve,
  removeCurve,
  validateSketch,
  type Curve,
  type Pt,
  type Sketch,
} from './sketch'

const eps = 1e-6
const tau = 2 * Math.PI
const add = (a: Pt, b: Pt): Pt => [a[0] + b[0], a[1] + b[1]]
const sub = (a: Pt, b: Pt): Pt => [a[0] - b[0], a[1] - b[1]]
const times = (a: Pt, t: number): Pt => [a[0] * t, a[1] * t]
const dot = (a: Pt, b: Pt) => a[0] * b[0] + a[1] * b[1]
const cross = (a: Pt, b: Pt) => a[0] * b[1] - a[1] * b[0]
const norm = (a: number) => ((a % tau) + tau) % tau
const normal = (v: Pt): Pt => [-v[1], v[0]]
const polar = (t: number): Pt => [Math.cos(t), Math.sin(t)]

type Line = { kind: 'line'; a: Pt; dir: Pt }
type Arc = { kind: 'arc'; o: Pt; r: number; start: number; sweep: number }
type Span = Line | Arc
const at = (c: Span, t: number) =>
  c.kind === 'line' ? add(c.a, times(c.dir, t)) : add(c.o, times(polar(c.start + c.sweep * t), c.r))
function span(s: Sketch, e: Curve): Span {
  const a = s.points[e.a]
  if (e.type === 'line') return { kind: 'line', a, dir: sub(s.points[e.b!], a) }
  if (e.type === 'arc') return { kind: 'arc', ...arcData(a, s.points[e.b!], s.points[e.via!]) }
  if (e.type === 'circle') return { kind: 'arc', o: a, r: e.r!, start: 0, sweep: tau }
  throw Error('此操作支持直线、圆弧和圆')
}
function parameter(c: Span, p: Pt) {
  if (c.kind === 'line') return dot(sub(p, c.a), c.dir) / dot(c.dir, c.dir)
  const a = Math.atan2(p[1] - c.o[1], p[0] - c.o[0])
  const delta = norm(Math.sign(c.sweep) * (a - c.start))
  return (delta > tau - eps ? 0 : delta) / Math.abs(c.sweep)
}
function intersections(a: Span, b: Span): Pt[] {
  if (a.kind === 'line' && b.kind === 'line') {
    const d = cross(a.dir, b.dir)
    return Math.abs(d) <= eps ? [] : [at(a, cross(sub(b.a, a.a), b.dir) / d)]
  }
  if (a.kind === 'arc' && b.kind === 'line') return intersections(b, a)
  if (a.kind === 'line' && b.kind === 'arc') {
    const u = sub(a.a, b.o),
      n = dot(a.dir, a.dir),
      v = dot(a.dir, u)
    const h = v * v - n * (dot(u, u) - b.r * b.r)
    if (h < -eps) return []
    return [...new Set([-Math.sqrt(Math.max(0, h)), Math.sqrt(Math.max(0, h))])].map((x) =>
      at(a, (-v + x) / n),
    )
  }
  if (a.kind !== 'arc' || b.kind !== 'arc') return []
  const d = dist(a.o, b.o)
  if (d <= eps || d > a.r + b.r + eps || d < Math.abs(a.r - b.r) - eps) return []
  const u = times(sub(b.o, a.o), 1 / d),
    x = (a.r ** 2 - b.r ** 2 + d ** 2) / (2 * d)
  const base = add(a.o, times(u, x)),
    h = Math.sqrt(Math.max(0, a.r ** 2 - x ** 2))
  return h <= eps ? [base] : [add(base, times(normal(u), h)), add(base, times(normal(u), -h))]
}
function append(s: Sketch, geometry: Span, from: number, to: number, construction?: boolean, id?: number) {
  const result =
    geometry.kind === 'line'
      ? drawCurve(s, 'line', [at(geometry, from), at(geometry, to)], construction)
      : drawCurve(
          s,
          'arc',
          [at(geometry, from), at(geometry, to), at(geometry, (from + to) / 2)],
          construction,
        )
  if (id !== undefined) result.curves.at(-1)!.id = id
  return result
}
function editable(e: Curve) {
  if (e.sourceEdge) throw Error('请先解除投影关联')
}

export function trimOrExtend(s: Sketch, target: Curve, boundary: Curve, end: 'a' | 'b', extend: boolean) {
  editable(target)
  if (target.id === boundary.id || !['line', 'arc'].includes(target.type))
    throw Error('请选择待编辑的直线或圆弧及另一条边界')
  const a = span(s, target),
    b = span(s, boundary)
  const points = intersections(a, b).filter((p) => {
    const t = parameter(b, p)
    return t >= -eps && t <= 1 + eps
  })
  const edge = end === 'a' ? 0 : 1
  const candidates = points
    .map((p) => {
      let t = parameter(a, p)
      if (extend && a.kind === 'arc' && end === 'a' && t > 1) t -= tau / Math.abs(a.sweep)
      return t
    })
    .filter((t) => (extend ? (end === 'a' ? t < -eps : t > 1 + eps) : t > eps && t < 1 - eps))
  candidates.sort((a, b) => Math.abs(a - edge) - Math.abs(b - edge))
  if (!candidates.length) throw Error(extend ? '该端沿边延伸后未与边界相交' : '图元在两端之间没有有效交点')
  const t = candidates[0]
  return append(
    removeCurve(s, target.id),
    a,
    end === 'a' ? t : 0,
    end === 'a' ? 1 : t,
    target.construction,
    target.id,
  )
}

export function sketchCorner(s: Sketch, a: Curve, b: Curve, size: number, rounded: boolean) {
  editable(a)
  editable(b)
  if (!(
    a.type === 'line' &&
    b.type === 'line' &&
    size > 0 &&
    a.id !== b.id &&
    !!a.construction === !!b.construction
  ))
    throw Error('请选择同为实线或构造线的两条相邻直线')
  const pairs = [a.a, a.b!].flatMap((x) => [b.a, b.b!].map((y) => [x, y]))
  const joint = pairs.find(([x, y]) => dist(s.points[x], s.points[y]) <= eps)
  if (!joint) throw Error('两条直线需要共用端点')
  const p = s.points[joint[0]]
  const pa = s.points[a.a === joint[0] ? a.b! : a.a],
    pb = s.points[b.a === joint[1] ? b.b! : b.a]
  const u = times(sub(pa, p), 1 / dist(pa, p)),
    v = times(sub(pb, p), 1 / dist(pb, p))
  const half = Math.acos(Math.max(-1, Math.min(1, dot(u, v)))) / 2
  if (half < eps || half > Math.PI / 2 - eps) throw Error('平行直线无法形成转角')
  const d = rounded ? size / Math.tan(half) : size
  if (d >= Math.min(dist(pa, p), dist(pb, p)) - eps) throw Error('尺寸超过相邻边的长度')
  const q = add(p, times(u, d)),
    r = add(p, times(v, d))
  const cut = (base: Sketch, e: Curve, first: boolean, old: Pt, join: Pt) => {
    const c = drawCurve(base, 'line', first ? [join, old] : [old, join], e.construction)
    c.curves.at(-1)!.id = e.id
    return c
  }
  let out = cut(removeCurve(removeCurve(s, a.id), b.id), a, a.a === joint[0], pa, q)
  out = cut(out, b, b.a === joint[1], pb, r)
  const mid = add(p, times(add(u, v), (size / Math.sin(half) - size) / (2 * Math.cos(half))))
  out = drawCurve(out, rounded ? 'arc' : 'line', [q, r, mid], a.construction)
  if (rounded) {
    const id = out.curves.at(-1)!.id
    out.rules.push(
      { kind: 'radius', a: id, value: size },
      { kind: 'tangent', a: a.id, b: id },
      { kind: 'tangent', a: b.id, b: id },
    )
  }
  validateSketch(out)
  return out
}

export function offsetContour(s: Sketch, member: number, distance: number) {
  if (!Number.isFinite(distance) || Math.abs(distance) <= eps) throw Error('请输入非零偏移量')
  const result = contours(s)
  const loop = result.loops.find((l) => l.members.includes(member))
  if (!loop) throw Error(result.error || '请选择闭环中的一条实线')
  const edges = loop.members.map((id) => s.curves.find((c) => c.id === id)!)
  if (edges.length === 1 && edges[0].type === 'circle') {
    const e = edges[0],
      p = s.points[e.a],
      r = e.r! - distance
    if (r < 0.001) throw Error('偏移后圆已收缩至零')
    const out = drawCurve(s, 'disk', [p, [p[0] + r, p[1]]])
    if (contours(out).error) throw Error('偏移圆和现有边线相交，请减小距离')
    return out
  }
  const area = loop.path.reduce((sum, p, i) => sum + cross(p, loop.path[(i + 1) % loop.path.length]), 0)
  const d = Math.sign(area) * distance
  let atPoint = loop.path[0]
  const original: Span[] = []
  const shifted = edges.map((e): Span => {
    let c = span(s, e)
    if (dist(at(c, 0), atPoint) > eps)
      c =
        c.kind === 'line'
          ? { kind: 'line', a: at(c, 1), dir: times(c.dir, -1) }
          : { ...c, start: c.start + c.sweep, sweep: -c.sweep }
    atPoint = at(c, 1)
    original.push(c)
    if (c.kind === 'line') return { ...c, a: add(c.a, times(normal(c.dir), d / Math.hypot(...c.dir))) }
    const r = c.r - Math.sign(c.sweep) * d
    if (r < 0.001) throw Error('偏移后圆弧半径不足')
    return { ...c, r }
  })
  const joints = shifted.map((c, i) => {
    const next = shifted[(i + 1) % shifted.length]
    if (dist(at(c, 1), at(next, 0)) <= eps) return at(c, 1)
    const old = at(original[i], 1)
    const ends = intersections(c, next).sort((a, b) => dist(a, old) - dist(b, old))
    if (!ends.length) throw Error('偏移边线无法相交闭合')
    return ends[0]
  })
  let out = s
  for (const [i, c] of shifted.entries()) {
    let a = parameter(c, joints[(i + joints.length - 1) % joints.length]),
      b = parameter(c, joints[i])
    if (c.kind === 'arc') {
      const period = tau / Math.abs(c.sweep)
      a -= Math.round(a / period) * period
      b -= Math.round((b - 1) / period) * period
    }
    if (b <= a + eps) throw Error('偏移后边线反转或收缩，请减小距离')
    out = append(out, c, a, b)
  }
  if (contours(out).error) throw Error('偏移轮廓相交或未闭合，请减小距离')
  return out
}
