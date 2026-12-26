import type { EdgeRef } from './project'
// All sketch geometry lives in local millimetres. Shared IDs mean shared endpoints.
export type Pt = [number, number]
export type Curve = {
  id: number
  type: 'line' | 'arc' | 'circle' | 'ellipse' | 'spline'
  a: number
  b?: number
  via?: number
  control?: number
  r?: number
  construction?: boolean
  sourceEdge?: EdgeRef
}
const pairNames = {
  parallel: '平行',
  perpendicular: '垂直',
  equalLength: '等长',
  equalRadius: '等半径',
  tangent: '相切',
  externalTangent: '外切',
  angle: '夹角',
}
export type PairKind = keyof typeof pairNames
export function isCurveRule(kind: Rule['kind']): kind is PairKind {
  return Object.hasOwn(pairNames, kind)
}
function commonEnd(a: Curve, b: Curve) {
  return [a.a, a.b!].find((id) => id === b.a || id === b.b)
}
export function curveRelations(a: Curve, b: Curve): PairKind[] {
  if (a.id === b.id) return []
  if (a.type === 'line' && b.type === 'line') return ['parallel', 'perpendicular', 'equalLength', 'angle']
  if (!['line', 'arc', 'circle'].includes(a.type) || !['line', 'arc', 'circle'].includes(b.type)) return []
  if (a.type !== 'line' && b.type !== 'line') {
    if (a.type === 'arc' && b.type === 'arc' && commonEnd(a, b)) return ['equalRadius', 'tangent']
    return a.type === 'circle' && b.type === 'circle' && a.a !== b.a
      ? ['equalRadius', 'externalTangent']
      : ['equalRadius']
  }
  const [line, round] = a.type === 'line' ? [a, b] : [b, a]
  if (round.type === 'arc') return commonEnd(line, round) ? ['tangent'] : []
  return line.a === round.a || line.b === round.a ? [] : ['tangent']
}

export const relationNames = {
  ...pairNames,
  semicircle: '半圆',
  horizontal: '水平',
  vertical: '垂直',
  coincident: '重合',
  symmetric: '中心对称',
  mirror: '左右对称',
  x: '横坐标',
  y: '纵坐标',
  dx: '水平距离',
  dy: '垂直距离',
  length: '长度',
  radius: '半径',
  pointOnLine: '点在线上',
}
export type Rule = { kind: keyof typeof relationNames; a: number; b?: number; value?: number }
export type Sketch = { next: number; points: Record<number, Pt>; curves: Curve[]; rules: Rule[] }
export type Tool =
  'select' | 'line' | 'rect' | 'centerRect' | 'disk' | 'arc' | 'slot' | 'ellipse' | 'spline' | 'dimension'
export type Loop = { id: number; path: Pt[]; members: number[] }
export const blankSketch = (): Sketch => ({ next: 1, points: {}, curves: [], rules: [] })
export const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1])
export const round = (v: number) => Math.round(v * 1e6) / 1e6
export const mid = (a: Pt, b: Pt): Pt => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
const tau = 2 * Math.PI
const norm = (n: number) => ((n % tau) + tau) % tau
export function arcData(a: Pt, b: Pt, m: Pt) {
  const x = b[0] - a[0],
    y = b[1] - a[1],
    u = m[0] - a[0],
    v = m[1] - a[1]
  const det = 2 * (x * v - y * u)
  if (Math.abs(det) < 1e-8) throw Error('圆弧的三个点不能共线')
  const o: Pt = [
    a[0] + ((x * x + y * y) * v - (u * u + v * v) * y) / det,
    a[1] + ((u * u + v * v) * x - (x * x + y * y) * u) / det,
  ]
  const angle = (p: Pt) => Math.atan2(p[1] - o[1], p[0] - o[0])
  const start = angle(a),
    end = norm(angle(b) - start)
  return { o, r: dist(o, a), start, sweep: norm(angle(m) - start) < end ? end : end - tau }
}
export function polyline(s: Sketch, e: Curve): Pt[] {
  const p = s.points,
    a = p[e.a],
    b = p[e.b!]
  if (e.type === 'line') return [a, b]
  if (e.type === 'ellipse') {
    const c = p[e.via!]
    const pts = Array.from({ length: 192 }, (_, i): Pt => {
      const t = (tau * i) / 192
      return [0, 1].map((j) => a[j] + (b[j] - a[j]) * Math.cos(t) + (c[j] - a[j]) * Math.sin(t)) as Pt
    })
    return [...pts, pts[0]]
  }
  if (e.type === 'spline') {
    const u = p[e.via!],
      v = p[e.control!]
    return Array.from({ length: 129 }, (_, i): Pt => {
      const t = i / 128,
        q = 1 - t
      return [0, 1].map(
        (j) => q ** 3 * a[j] + 3 * q ** 2 * t * u[j] + 3 * q * t ** 2 * v[j] + t ** 3 * b[j],
      ) as Pt
    })
  }
  const { o, r, start, sweep } =
    e.type === 'arc' ? arcData(a, b, p[e.via!]) : { o: a, r: e.r!, start: 0, sweep: tau }
  const n = Math.max(8, Math.ceil((128 * Math.abs(sweep)) / tau))
  const pts = Array.from({ length: n + 1 }, (_, i): Pt => [
    o[0] + r * Math.cos(start + (sweep * i) / n),
    o[1] + r * Math.sin(start + (sweep * i) / n),
  ])
  if (e.type === 'arc') {
    pts[0] = a
    pts[n] = b
  } else pts[n] = pts[0]
  return pts
}
export const closedCurve = (e: Curve) => e.type === 'circle' || e.type === 'ellipse'

// Conjugate axes also describe the orthographic projection of a tilted circle.
export function ellipseAxes(o: Pt, a: Pt, b: Pt) {
  const u = [a[0] - o[0], a[1] - o[1]],
    v = [b[0] - o[0], b[1] - o[1]]
  const xx = u[0] ** 2 + v[0] ** 2,
    yy = u[1] ** 2 + v[1] ** 2
  const xy = u[0] * u[1] + v[0] * v[1]
  const angle = Math.atan2(2 * xy, xx - yy) / 2
  const major = Math.sqrt((xx + yy + Math.hypot(xx - yy, 2 * xy)) / 2)
  const minor = Math.abs(u[0] * v[1] - u[1] * v[0]) / major
  return { major, minor, direction: [Math.cos(angle), Math.sin(angle)] as Pt }
}
export function drawCurve(previous: Sketch, tool: Tool, positions: Pt[], construction = false) {
  const s = structuredClone(previous)
  const point = (p: Pt) => {
    for (const id of Object.keys(s.points)) if (dist(p, s.points[+id]) < 1e-7) return +id
    s.points[s.next] = p
    return s.next++
  }
  function add(e: Omit<Curve, 'id'>) {
    const id = s.next++
    s.curves.push({ ...e, id, construction })
    return id
  }
  const [a, b, m] = positions
  if (dist(a, b) < 0.001) throw Error('请选择不同的点')
  if (tool === 'rect' || tool === 'centerRect') {
    const start: Pt = tool === 'rect' ? a : [2 * a[0] - b[0], 2 * a[1] - b[1]]
    if (Math.abs(start[0] - b[0]) < 0.001 || Math.abs(start[1] - b[1]) < 0.001)
      throw Error('矩形的长宽必须大于零')
    const corners = [point(start), point([b[0], start[1]]), point(b), point([start[0], b[1]])]
    corners.forEach((id, i) => {
      const end = corners[(i + 1) % 4]
      add({ type: 'line', a: id, b: end })
      s.rules.push({ kind: i % 2 ? 'vertical' : 'horizontal', a: id, b: end })
    })
    if (tool === 'centerRect' && a[0] === 0 && a[1] === 0)
      s.rules.push({ kind: 'symmetric', a: corners[0], b: corners[2] })
  } else if (tool === 'slot') {
    const length = dist(a, b)
    const r = m && dist(b, m)
    if (!r || r < 0.001) throw Error('请指定大于零的槽端半径')
    const u = ((b[0] - a[0]) * r) / length,
      v = ((b[1] - a[1]) * r) / length
    const p = point([a[0] - v, a[1] + u]),
      q = point([b[0] - v, b[1] + u])
    const t = point([b[0] + v, b[1] - u]),
      w = point([a[0] + v, a[1] - u])
    const top = add({ type: 'line', a: p, b: q })
    const end = add({ type: 'arc', a: q, b: t, via: point([b[0] + u, b[1] + v]) })
    const bottom = add({ type: 'line', a: t, b: w })
    const start = add({ type: 'arc', a: w, b: p, via: point([a[0] - u, a[1] - v]) })
    if (a[0] === b[0] || a[1] === b[1])
      s.rules.push({ kind: a[0] === b[0] ? 'vertical' : 'horizontal', a: p, b: q })
    // Each semicircle's two ends have parallel tangents. One tangency per
    // cap plus parallel sides locks all four joins without redundant rows.
    s.rules.push(
      { kind: 'parallel', a: top, b: bottom },
      { kind: 'semicircle', a: end },
      { kind: 'semicircle', a: start },
      { kind: 'tangent', a: top, b: end },
      { kind: 'tangent', a: bottom, b: start },
      { kind: 'length', a: p, b: q, value: length },
      { kind: 'radius', a: end, value: r },
    )
  } else if (tool === 'ellipse') {
    const length = dist(a, b),
      u = (b[0] - a[0]) / length,
      v = (b[1] - a[1]) / length
    const h = (m[1] - a[1]) * u - (m[0] - a[0]) * v
    add({ type: 'ellipse', a: point(a), b: point(b), via: point([a[0] - h * v, a[1] + h * u]) })
  } else if (tool === 'spline')
    add({ type: 'spline', a: point(a), b: point(b), via: point(m), control: point(positions[3]) })
  else if (tool === 'disk') add({ type: 'circle', a: point(a), r: dist(a, b) })
  else if (tool === 'arc') {
    arcData(a, b, m)
    add({ type: 'arc', a: point(a), b: point(b), via: point(m) })
  } else if (tool === 'line') {
    const from = point(a),
      to = point(b)
    add({ type: 'line', a: from, b: to })
    if (a[0] === b[0] || a[1] === b[1])
      s.rules.push({ kind: a[0] === b[0] ? 'vertical' : 'horizontal', a: from, b: to })
  }
  validateSketch(s)
  return s
}
export function removeCurve(s: Sketch, id: number): Sketch {
  const curves = s.curves.filter((c) => c.id !== id)
  const used = new Set(curves.flatMap((e) => [e.a, e.b, e.via, e.control]))
  const points = Object.fromEntries(Object.entries(s.points).filter(([key]) => used.has(+key)))
  const rules = s.rules.filter((r) =>
    isCurveRule(r.kind)
      ? r.a !== id && r.b !== id
      : r.kind === 'pointOnLine'
        ? r.b !== id && used.has(r.a)
        : r.kind === 'radius' || r.kind === 'semicircle'
          ? r.a !== id
          : used.has(r.a) && (!r.b || used.has(r.b)),
  )
  return { ...s, curves, points, rules }
}

type Equation = { vars: number[]; eval: (x: number[]) => number; rule?: number }
const numeric = new Set(['x', 'y', 'dx', 'dy', 'length', 'radius', 'angle'])
export class SketchConflict extends Error {
  readonly rules: number[]
  constructor(rules: number[], definitions: Rule[]) {
    super(
      '约束冲突 · ' +
        rules.map((i) => relationNames[definitions[i].kind] + ' #' + (i + 1)).join('、') +
        '。已保留上次有效位置。',
    )
    this.rules = rules
  }
}
export function isDimension(r: Rule) {
  return numeric.has(r.kind)
}
// Curve relations reference curve IDs. Derive the residual from the current
// points each iteration, including any endpoints shared by the two curves.
function curveEquation(
  s: Sketch,
  rule: Rule,
  vals: number[],
  pos: Map<number, number>,
  radius: Map<number, number>,
): Equation {
  const a = s.curves.find((c) => c.id === rule.a),
    b = s.curves.find((c) => c.id === rule.b)
  const kind = rule.kind
  if (!a || !b || !isCurveRule(kind) || !curveRelations(a, b).includes(kind))
    throw Error('几何关系引用的图元无效')
  const vars: number[] = []
  for (const c of [a, b]) {
    for (const id of [c.a, c.b, c.via]) {
      if (id !== undefined) vars.push(pos.get(id)!, pos.get(id)! + 1)
    }
    if (c.type === 'circle') vars.push(radius.get(c.id)!)
  }
  const point = (x: number[], id: number): Pt => [x[pos.get(id)!], x[pos.get(id)! + 1]]
  const vector = (x: number[], c: Curve): Pt => {
    const p = point(x, c.a),
      q = point(x, c.b!)
    return [q[0] - p[0], q[1] - p[1]]
  }
  const arc = (x: number[], c: Curve) => arcData(point(x, c.a), point(x, c.b!), point(x, c.via!))
  const rad = (x: number[], c: Curve) => (c.type === 'circle' ? x[radius.get(c.id)!] : arc(x, c).r)
  const length = (x: number[], c: Curve) => Math.hypot(...vector(x, c))
  if (kind === 'equalLength') return { vars, eval: (x) => length(x, a) - length(x, b) }
  if (kind === 'equalRadius') return { vars, eval: (x) => rad(x, a) - rad(x, b) }
  if (kind === 'externalTangent')
    return { vars, eval: (x) => dist(point(x, a.a), point(x, b.a)) - rad(x, a) - rad(x, b) }
  if (kind === 'tangent' && a.type === 'arc' && b.type === 'arc') {
    const id = commonEnd(a, b)!
    const angle = (x: number[]) => {
      const p = point(x, id),
        u = arc(x, a).o,
        v = arc(x, b).o
      return Math.atan2(cross(p, u, v), (u[0] - p[0]) * (v[0] - p[0]) + (u[1] - p[1]) * (v[1] - p[1]))
    }
    const target = Math.round(angle(vals) / Math.PI) * Math.PI
    return { vars, eval: (x) => Math.atan2(Math.sin(angle(x) - target), Math.cos(angle(x) - target)) }
  }
  if (kind === 'tangent') {
    const [line, round] = a.type === 'line' ? [a, b] : [b, a]
    if (round.type === 'arc') {
      // Distance-to-line has zero derivative at a shared tangent endpoint.
      // Instead constrain the endpoint radius to be normal to the line.
      const id = commonEnd(line, round)!
      return {
        vars,
        eval: (x) => {
          const u = vector(x, line),
            p = point(x, id),
            o = arc(x, round).o
          return ((p[0] - o[0]) * u[0] + (p[1] - o[1]) * u[1]) / length(x, line)
        },
      }
    }
    const distance = (x: number[]) =>
      cross(point(x, line.a), point(x, line.b!), point(x, round.a)) / length(x, line)
    const sign = distance(vals) < 0 ? -1 : 1
    return { vars, eval: (x) => distance(x) - sign * rad(x, round) }
  }
  // Use a signed angle with the nearest orientation fixed for this solve.
  // Dot/cross alone would stall when starting exactly 90 degrees off target.
  const angle = (x: number[]) => {
    const u = vector(x, a),
      v = vector(x, b)
    return Math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1])
  }
  const base = kind === 'angle' ? (rule.value! * Math.PI) / 180 : kind === 'parallel' ? 0 : Math.PI / 2
  const start = angle(vals)
  const target =
    kind === 'angle' ? (start < 0 ? -base : base) : base + Math.round((start - base) / Math.PI) * Math.PI
  return {
    vars,
    eval: (x) => {
      const d = angle(x) - target
      return Math.atan2(Math.sin(d), Math.cos(d))
    },
  }
}

function system(s: Sketch) {
  const vals: number[] = [],
    pos = new Map<number, number>(),
    radius = new Map<number, number>()
  for (const id of Object.keys(s.points)) {
    pos.set(+id, vals.length)
    vals.push(...s.points[+id])
  }
  for (const e of s.curves)
    if (e.type === 'circle') {
      radius.set(e.id, vals.length)
      vals.push(e.r!)
    }
  const eq: Equation[] = []
  const scalar = (i: number, v: number) => eq.push({ vars: [i], eval: (x) => x[i] - v })
  // Bound curves are driven by upstream geometry. Pin shared endpoints once.
  const pinned = new Set<number>()
  for (const c of s.curves)
    if (c.sourceEdge) {
      for (const id of [c.a, c.b, c.via]) {
        if (id === undefined || pinned.has(id)) continue
        const k = pos.get(id)!
        scalar(k, vals[k])
        scalar(k + 1, vals[k + 1])
        pinned.add(id)
      }
      if (c.type === 'circle') scalar(radius.get(c.id)!, c.r!)
    }
  for (const [id, rule] of s.rules.entries()) {
    const first = eq.length
    const { kind, a, b, value } = rule
    const i = pos.get(a)!,
      j = pos.get(b!)!
    if (isCurveRule(kind)) eq.push(curveEquation(s, rule, vals, pos, radius))
    else if (kind === 'pointOnLine') {
      const line = s.curves.find((curve) => curve.id === b && curve.type === 'line')!
      const u = pos.get(line.a)!,
        v = pos.get(line.b!)!
      eq.push({
        vars: [i, i + 1, u, u + 1, v, v + 1],
        eval: (x) => {
          const p: Pt = [x[u], x[u + 1]],
            q: Pt = [x[v], x[v + 1]]
          return cross(p, q, [x[i], x[i + 1]]) / dist(p, q)
        },
      })
    } else if (kind === 'semicircle') {
      const c = s.curves.find((c) => c.id === a && c.type === 'arc')
      if (!c) throw Error('半圆引用无效')
      const [u, v, w] = [c.a, c.b!, c.via!].map((id) => pos.get(id)!)
      const sign = cross(s.points[c.a], s.points[c.b!], s.points[c.via!]) < 0 ? -1 : 1
      const vars = [u, u + 1, v, v + 1, w, w + 1]
      eq.push(
        { vars, eval: (x) => x[w] - (x[u] + x[v] - sign * (x[v + 1] - x[u + 1])) / 2 },
        { vars, eval: (x) => x[w + 1] - (x[u + 1] + x[v + 1] + sign * (x[v] - x[u])) / 2 },
      )
    } else if (kind === 'radius') {
      const e = s.curves.find((e) => e.id === a)!
      if (e.type === 'circle') scalar(radius.get(a)!, value!)
      else {
        const [u, v, w] = [e.a, e.b!, e.via!].map((k) => pos.get(k)!)
        eq.push({
          vars: [u, u + 1, v, v + 1, w, w + 1],
          eval: (x) => arcData([x[u], x[u + 1]], [x[v], x[v + 1]], [x[w], x[w + 1]]).r - value!,
        })
      }
    } else if (kind === 'x' || kind === 'y') scalar(i + (kind === 'x' ? 0 : 1), value!)
    else if (kind === 'length')
      eq.push({
        vars: [i, i + 1, j, j + 1],
        eval: (x) => Math.hypot(x[i] - x[j], x[i + 1] - x[j + 1]) - value!,
      })
    else {
      for (const axis of [0, 1]) {
        if ((kind === 'horizontal' || kind === 'dy') && !axis) continue
        if ((kind === 'vertical' || kind === 'dx') && axis) continue
        const k = i + axis,
          l = j + axis
        const sign = kind === 'symmetric' || (kind === 'mirror' && !axis) ? 1 : -1
        eq.push({ vars: [k, l], eval: (x) => x[l] + sign * x[k] - (value ?? 0) })
      }
    }
    for (let j = first; j < eq.length; j++) eq[j].rule = id
  }
  return { vals, pos, radius, eq }
}

// Orthogonalize the Jacobian rows to get a minimum displacement update.
// Optional drag coordinates come last, so constrained directions take precedence.
function step(rows: Equation[], x: number[], hard: number) {
  const basis: number[][] = [],
    delta = x.map(() => 0)
  let rank = 0
  for (const [n, { vars, eval: fn }] of rows.entries()) {
    const jac = x.map(() => 0)
    let residual = -fn(x)
    for (const k of new Set(vars)) {
      const before = x[k],
        h = 1e-5
      x[k] = before + h
      const above = fn(x)
      x[k] = before - h
      jac[k] = (above - fn(x)) / (2 * h)
      x[k] = before
      residual -= jac[k] * delta[k]
    }
    for (const unit of basis) {
      let dot = 0
      for (let j = 0; j < x.length; j++) dot += jac[j] * unit[j]
      if (Math.abs(dot) > 1e-12) for (let j = 0; j < x.length; j++) jac[j] -= dot * unit[j]
    }
    const scale = Math.hypot(...jac)
    if (scale < 1e-7) continue
    if (n < hard) rank++
    for (let j = 0; j < x.length; j++) {
      jac[j] /= scale
      delta[j] += (jac[j] * residual) / scale
    }
    basis.push(jac)
  }
  return { delta, rank }
}
export function degrees(s: Sketch) {
  const { vals, eq } = system(s)
  return vals.length - step(eq, vals, eq.length).rank
}
export function solve(s: Sketch, drag?: { id: number; to: Pt }) {
  const { vals, pos, radius, eq } = system(s)
  const hard = eq.length
  if (drag)
    drag.to.forEach((v, d) => {
      const i = pos.get(drag.id)! + d
      eq.push({ vars: [i], eval: (x) => x[i] - v })
    })
  function iterate(rows: Equation[]) {
    const x = vals.slice()
    for (let n = 0; n < 30; n++) {
      const { delta } = step(rows, x, hard)
      if (Math.hypot(...delta) < 1e-8) break
      x.forEach((_, j) => (x[j] += delta[j]))
    }
    const out = structuredClone(s)
    for (const [id, i] of pos) out.points[id] = [x[i], x[i + 1]]
    for (const e of out.curves) if (e.type === 'circle') e.r = x[radius.get(e.id)!]
    validateSketch(out)
    return out
  }
  // A new angle or tangency should rotate/translate free geometry before
  // resizing it. Temporary rows come last and never affect the saved DOF.
  const last = s.rules.at(-1)
  if (
    !drag &&
    last &&
    ['parallel', 'perpendicular', 'tangent', 'externalTangent', 'angle'].includes(last.kind) &&
    Math.abs(eq[hard - 1].eval(vals)) > 1e-5
  ) {
    const preferred = eq.slice()
    for (const curve of s.curves) {
      if (curve.id !== last.a && curve.id !== last.b) continue
      if (curve.type === 'line') {
        const a = pos.get(curve.a)!,
          b = pos.get(curve.b!)!
        const original = dist(s.points[curve.a], s.points[curve.b!])
        preferred.push({
          vars: [a, a + 1, b, b + 1],
          eval: (x) => Math.hypot(x[a] - x[b], x[a + 1] - x[b + 1]) - original,
        })
      } else if (curve.type === 'circle') {
        const index = radius.get(curve.id)!
        preferred.push({ vars: [index], eval: (x) => x[index] - curve.r! })
      }
    }
    try {
      return iterate(preferred)
    } catch {
      // Near a singularity the temporary rows can prevent convergence.
    }
  }
  return iterate(eq)
}
export function validateSketch(s: Sketch) {
  if (
    !s ||
    !Number.isSafeInteger(s.next) ||
    s.next < 1 ||
    !Array.isArray(s.curves) ||
    !Array.isArray(s.rules) ||
    !s.points ||
    typeof s.points !== 'object' ||
    Array.isArray(s.points) ||
    s.curves.length > 128 ||
    s.rules.length > 256 ||
    Object.keys(s.points).length > 384
  )
    throw Error('草图格式无效或超过 128 个图元、256 条约束')
  const ids = new Set<number>()
  const check = (id: number) => {
    if (!Number.isInteger(id) || id < 1 || id >= s.next || ids.has(id)) throw Error('草图编号异常')
    ids.add(id)
  }
  for (const [id, p] of Object.entries(s.points)) {
    check(+id)
    if (!Array.isArray(p) || p.length !== 2 || !p.every((n) => Number.isFinite(n) && Math.abs(n) <= 10000))
      throw Error('请输入有效坐标')
  }
  for (const e of s.curves) {
    check(e.id)
    if (e.construction !== undefined && typeof e.construction !== 'boolean') throw Error('构造标记无效')
    if (
      !['circle', 'line', 'arc', 'ellipse', 'spline'].includes(e.type) ||
      !s.points[e.a] ||
      !Number.isInteger(e.a)
    )
      throw Error('无效图元')
    if (e.type === 'circle') {
      if (!Number.isFinite(e.r) || e.r! < 0.001 || e.r! > 10000) throw Error('半径无效')
    } else {
      if (!Number.isInteger(e.b) || !s.points[e.b!] || dist(s.points[e.a], s.points[e.b!]) < 0.0001)
        throw Error('存在零长度边')
      if (e.type !== 'line' && (!Number.isInteger(e.via) || !s.points[e.via!])) throw Error('曲线缺少控制点')
      if (e.type === 'arc') {
        if (arcData(s.points[e.a], s.points[e.b!], s.points[e.via!]).r > 10000)
          throw Error('圆弧半径过大，请远离弦线选择第三点')
      }
      if (e.type === 'ellipse') {
        const { major, minor } = ellipseAxes(s.points[e.a], s.points[e.b!], s.points[e.via!])
        if (!(minor >= 0.001 && major <= 10000)) throw Error('椭圆半轴无效')
      }
      if (e.type === 'spline' && (!Number.isInteger(e.control) || !s.points[e.control!]))
        throw Error('样条缺少第二个控制点')
    }
  }
  const pairs = new Set<string>()
  for (const r of s.rules) {
    if (!r || typeof r.kind !== 'string' || !Object.hasOwn(relationNames, r.kind) || !Number.isInteger(r.a))
      throw Error('未知约束')
    if (isCurveRule(r.kind)) {
      if (!Number.isInteger(r.b)) throw Error('几何关系缺少第二个图元')
      const key = [r.kind, Math.min(r.a, r.b!), Math.max(r.a, r.b!)].join('/')
      if (pairs.has(key)) throw Error('几何关系重复')
      pairs.add(key)
    } else if (r.kind === 'pointOnLine') {
      const line = s.curves.find((e) => e.id === r.b && e.type === 'line')
      if (!s.points[r.a] || !line || r.a === line.a || r.a === line.b) throw Error('请选择独立点与直线')
    } else if (r.kind === 'semicircle') {
      if (r.b !== undefined || !s.curves.some((e) => e.id === r.a && e.type === 'arc'))
        throw Error('半圆引用无效')
    } else if (r.kind === 'radius') {
      if (!s.curves.some((e) => e.id === r.a && (e.type === 'arc' || e.type === 'circle')))
        throw Error('半径引用无效')
    } else if (
      !s.points[r.a] ||
      (!['x', 'y'].includes(r.kind) && (!Number.isInteger(r.b) || !s.points[r.b!] || r.a === r.b))
    )
      throw Error('约束点无效')
    if (isDimension(r) ? !Number.isFinite(r.value) : r.value !== undefined) throw Error('约束值无效')
    if (['length', 'radius'].includes(r.kind) && r.value! <= 0) throw Error('尺寸必须大于零')
    if (r.kind === 'angle' && !(r.value! > 0 && r.value! < 180)) throw Error('夹角须在 0° 与 180° 之间')
  }
  const { eq, vals } = system(s)
  const failed = eq.filter((row) => !(Math.abs(row.eval(vals)) <= 1e-5))
  if (failed.length) {
    const touched = new Set(failed.flatMap((row) => row.vars))
    const bad = eq.filter((row) => row.rule !== undefined && row.vars.some((v) => touched.has(v)))
    throw new SketchConflict([...new Set(bad.map((row) => row.rule!))].slice(0, 8), s.rules)
  }
}

const cross = (a: Pt, b: Pt, c: Pt) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
type Segment = { a: Pt; b: Pt; edge: number; loop: number; i: number; size: number }
function intersects(s: Segment, t: Segment) {
  const { a, b } = s,
    { a: c, b: d } = t
  const sign = (x: number) => (Math.abs(x) < 1e-9 ? 0 : Math.sign(x))
  return sign(cross(a, b, c)) * sign(cross(a, b, d)) <= 0 && sign(cross(c, d, a)) * sign(cross(c, d, b)) <= 0
}
// Build a degree-two graph, chain edges in either orientation and reject crossings.
export function contours(s: Sketch): { loops: Loop[]; bad: number[]; error: string } {
  const invalid = (error: string, ...bad: number[]) => ({ error, bad, loops: [] })
  const edges = s.curves.filter((e) => !e.construction)
  if (!edges.length) return invalid('请绘制封闭轮廓')
  const nodes: Pt[] = [],
    links: Curve[][] = [],
    ends = new Map<number, number[]>(),
    loops: Loop[] = [],
    segments: Segment[] = []
  const node = (p: Pt) => {
    let i = nodes.findIndex((q) => dist(p, q) < 1e-5)
    if (i < 0) {
      i = nodes.length
      nodes.push(p)
      links.push([])
    }
    return i
  }
  for (const e of edges)
    if (!closedCurve(e)) {
      const pair = [node(s.points[e.a]), node(s.points[e.b!])]
      ends.set(e.id, pair)
      for (const i of pair) links[i].push(e)
    }
  const wrong = links.find((row) => row.length !== 2)
  if (wrong)
    return invalid(wrong.length < 2 ? '存在未闭合端点' : '端点存在重复或分叉', ...wrong.map((e) => e.id))
  const seen = new Set<number>()
  for (const first of edges) {
    if (seen.has(first.id)) continue
    const path: Pt[] = [],
      members: number[] = [],
      owners: number[] = []
    let edge = first,
      at = ends.get(edge.id)?.[0]
    while (!seen.has(edge.id)) {
      seen.add(edge.id)
      members.push(edge.id)
      const pts = polyline(s, edge),
        pair = ends.get(edge.id)
      if (pair && pair[0] !== at) pts.reverse()
      pts.pop()
      path.push(...pts)
      owners.push(...pts.map(() => edge.id))
      if (!pair) break
      at = pair[0] === at ? pair[1] : pair[0]
      edge = links[at].find((e) => e.id !== edge.id)!
    }
    if (path.length < 3) return invalid('轮廓重复或面积为零', ...members)
    path.forEach((a, i) =>
      segments.push({
        a,
        b: path[(i + 1) % path.length],
        edge: owners[i],
        loop: first.id,
        i,
        size: path.length,
      }),
    )
    loops.push({ id: first.id, path, members })
  }
  const minX = (e: Segment) => Math.min(e.a[0], e.b[0])
  segments.sort((a, b) => minX(a) - minX(b))
  for (let i = 0; i < segments.length; i++) {
    const u = segments[i]
    for (let j = i + 1; j < segments.length; j++) {
      const v = segments[j]
      if (minX(v) > Math.max(u.a[0], u.b[0]) + 1e-8) break
      if (
        Math.max(u.a[1], u.b[1]) < Math.min(v.a[1], v.b[1]) - 1e-8 ||
        Math.max(v.a[1], v.b[1]) < Math.min(u.a[1], u.b[1]) - 1e-8
      )
        continue
      const d = Math.abs(u.i - v.i)
      if (u.loop === v.loop && (d === 1 || d === u.size - 1)) {
        const [a, b, c] = u.b === v.a ? [u.a, u.b, v.b] : [v.a, v.b, u.b]
        if (
          Math.abs(cross(a, b, c)) < 1e-9 &&
          (a[0] - b[0]) * (c[0] - b[0]) + (a[1] - b[1]) * (c[1] - b[1]) > 0
        )
          return invalid('边线重叠', u.edge, v.edge)
        continue
      }
      if (intersects(u, v)) return invalid('轮廓相交或重叠', u.edge, v.edge)
    }
  }
  return { loops, error: '', bad: [] }
}
