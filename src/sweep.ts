import { arcData, dist, type Sketch, type Pt } from './sketch'
import { framePoint, type Frame } from './frame'
import { checkStrip } from './sweepClearance'

import { tau, eps, at, delta, dot, left, shift, tangent, type Segment } from './sweepGeometry'
// Order by endpoint connectivity, independent of the order and direction of drawing.
function chain(sketch: Sketch): { path: Segment[]; closed: boolean } {
  const edges = sketch.curves.filter((c) => !c.construction)
  if (!edges.length) throw Error('请用实线绘制扫描路径')
  const circle = edges.find((c) => c.type === 'circle')
  if (edges.some((c) => c.type === 'ellipse' || c.type === 'spline'))
    throw Error('扫描路径目前支持直线、圆弧和圆')
  if (circle) {
    if (edges.length !== 1) throw Error('圆形路径必须单独使用，请将其他图元转为构造线')
    const o = sketch.points[circle.a],
      r = circle.r!,
      a = shift(o, [1, 0], r)
    return { path: [{ a, b: a, arc: { o, r, start: 0, sweep: tau } }], closed: true }
  }
  const nodes: Pt[] = [],
    links: number[][] = []
  function node(p: Pt, i: number) {
    let id = nodes.findIndex((q) => dist(q, p) < eps)
    if (id < 0) {
      id = nodes.length
      nodes.push(p)
      links.push([])
    }
    links[id].push(i)
    if (links[id].length > 2) throw Error('扫描路径存在分叉，请只保留一条路径')
    return id
  }
  const ends = edges.map((c, i) => [node(sketch.points[c.a], i), node(sketch.points[c.b!], i)])
  const loose = links.flatMap((ids, i) => (ids.length === 1 ? [i] : []))
  if (loose.length > 2) throw Error('路径不连续，请连接相邻端点')
  const closed = loose.length === 0
  let id = loose[0] ?? 0
  const path: Segment[] = [],
    seen = new Set<number>()
  while (true) {
    const i = links[id].find((index) => !seen.has(index))
    if (i === undefined) break
    seen.add(i)
    const a = nodes[id]
    id = ends[i][0] === id ? ends[i][1] : ends[i][0]
    const b = nodes[id],
      edge = edges[i]
    if (dist(a, b) < eps) throw Error('路径长度不足')
    path.push({ a, b, arc: edge.type === 'arc' ? arcData(a, b, sketch.points[edge.via!]) : undefined })
  }
  if (path.length !== edges.length) throw Error('扫描只支持一条连续路径，请检查独立闭环')
  return { path, closed }
}
export type SweepPath = {
  parts: Segment[]
  closed: boolean
  length: number
  corners: number
  outer: number
  inner: number
  halfDepth?: number
}

export function sweepPath(sketch: Sketch, p: Record<string, number>): SweepPath {
  const { diameter, bend } = p
  const wall = p.form === undefined ? p.wall : 0
  const halfDepth = p.form === 2 ? p.depth / 2 : undefined
  if (halfDepth !== undefined && (!Number.isFinite(halfDepth) || halfDepth <= 0))
    throw Error('槽深必须大于零')
  const outer = diameter / 2,
    inner = wall ? outer - wall : 0
  if (![diameter, wall, bend].every(Number.isFinite) || diameter <= 0 || wall < 0 || bend <= 0)
    throw Error('请输入有效的扫描尺寸')
  if (wall >= outer) throw Error('壁厚必须小于外径的一半')
  const { path, closed } = chain(sketch)
  const corners = new Map<number, Segment>()
  const trim = path.map(() => [0, 0])
  for (const [i, part] of path.entries()) {
    if (part.arc && part.arc.r <= outer + eps)
      throw Error(halfDepth ? '路径圆弧半径必须大于槽宽的一半' : '路径圆弧半径必须大于截面半径')
    if (!closed && i === path.length - 1) continue
    const j = (i + 1) % path.length,
      next = path[j]
    const u = tangent(part, 1),
      v = tangent(next, 0)
    const turn = Math.atan2(dot(left(u), v), dot(u, v))
    if (Math.abs(turn) < 1e-7) continue
    if (Math.PI - Math.abs(turn) < 1e-6) throw Error('路径不能沿原方向折返')
    if (part.arc || next.arc) throw Error('圆弧与相邻路径必须相切，请添加相切关系')
    if (bend <= outer + eps)
      throw Error(halfDepth ? '弯曲半径必须大于槽宽的一半' : '弯曲半径必须大于截面半径')
    const cut = bend * Math.tan(Math.abs(turn) / 2)
    trim[i][1] = trim[j][0] = cut
    const a = shift(part.b, u, -cut),
      b = shift(part.b, v, cut)
    const o = shift(a, left(u), Math.sign(turn) * bend)
    corners.set(i, { a, b, arc: { r: bend, o, start: Math.atan2(a[1] - o[1], a[0] - o[0]), sweep: turn } })
  }
  const parts: Segment[] = []
  for (const [i, seg] of path.entries()) {
    if (seg.arc) parts.push(seg)
    else {
      const [d0, d1] = trim[i],
        length = dist(seg.a, seg.b) - d0 - d1
      if (length < -1e-7) throw Error('第 ' + (i + 1) + ' 段直线不够长，请减小弯曲半径或延长路径')
      const u = tangent(seg, 0)
      if (length > 1e-7) parts.push({ a: shift(seg.a, u, d0), b: shift(seg.b, u, -d1) })
    }
    if (corners.has(i)) parts.push(corners.get(i)!)
  }
  const length = parts.reduce(
    (sum, seg) => sum + (seg.arc ? seg.arc.r * Math.abs(seg.arc.sweep) : dist(seg.a, seg.b)),
    0,
  )
  checkStrip(parts, closed, outer)
  return { parts, closed, length, corners: corners.size, outer, inner, halfDepth }
}

export function sweepArea(path: SweepPath) {
  return path.halfDepth ? 4 * path.outer * path.halfDepth : Math.PI * (path.outer ** 2 - path.inner ** 2)
}

// Keep the sketch on the mouth of a flat groove, or at the zero-inset
// centreline of a round channel. A face's positive side points outwards.
export function sweepOffset(offset: number, sign: number, p: Record<string, number>, reverse = false) {
  const depth = p.form === 2 ? p.depth / 2 : (p.inset ?? 0)
  return offset + (reverse ? sign : -sign) * depth
}

export function sectionCorners(path: SweepPath): Pt[] {
  const r = path.outer,
    h = path.halfDepth!
  return [
    [r, h],
    [-r, h],
    [-r, -h],
    [r, -h],
  ]
}

// A transverse view through a long run also shows neighbouring passes.
// Orient the retained half away from the default isometric camera.
export function sweepPlane(path: SweepPath, basis: Frame, offset: number) {
  const length = (s: Segment) => (s.arc ? s.arc.r * Math.abs(s.arc.sweep) : dist(s.a, s.b))
  const run = path.parts.reduce((a, b) => (length(a) >= length(b) ? a : b))
  const mid = framePoint(basis, at(run, 0.5), offset)
  const n = framePoint(basis, tangent(run, 0.5), 0)
  if (n[0] * 0.53 - n[1] * 0.86 + n[2] * 0.45 > 0) for (let i = 0; i < 3; i++) n[i] *= -1
  return { n, offset: n.reduce((v, k, i) => v + k * mid[i], 0) }
}

// Each station uses the path's left normal and the sketch normal as a
// right-handed section frame. Reuse seam vertices, including on a closed path.
export function sweepMesh(path: SweepPath, basis: Frame, offset: number) {
  const stations: { pt: Pt; side: Pt }[] = []
  const station = (seg: Segment, t: number) => stations.push({ pt: at(seg, t), side: left(tangent(seg, t)) })
  for (const seg of path.parts) {
    const steps = seg.arc ? Math.max(2, Math.ceil((Math.abs(seg.arc.sweep) * 128) / tau)) : 1
    for (let i = 0; i < steps; i++) station(seg, i / steps)
  }
  if (!path.closed) station(path.parts.at(-1)!, 1)
  const corners = path.halfDepth ? sectionCorners(path) : undefined
  const n = corners ? 4 : 96,
    N = stations.length
  if (N > 1152) throw Error('扫描路径过长，请减少圆弧数量')
  const v: number[] = [],
    tri: number[] = []
  const ring = (i: number, j: number, inner = false) => (inner ? N * n : 0) + (i % N) * n + (j % n)
  const quad = (a: number, b: number, c: number, d: number) => tri.push(a, b, c, a, c, d)
  for (const inside of path.inner ? [false, true] : [false]) {
    const r = inside ? path.inner : path.outer
    for (let i = 0; i < N; i++) {
      const { pt, side } = stations[i]
      for (let j = 0; j < n; j++) {
        const angle = (j * tau) / n
        const [x, z] = corners ? corners[j] : [Math.cos(angle) * r, Math.sin(angle) * r]
        v.push(...framePoint(basis, shift(pt, side, x), offset + z))
        if (i === N - 1 && !path.closed) continue
        const a = ring(i, j, inside),
          b = ring(i, j + 1, inside),
          c = ring(i + 1, j + 1, inside),
          d = ring(i + 1, j, inside)
        if (inside) quad(a, d, c, b)
        else quad(a, b, c, d)
      }
    }
  }
  if (!path.closed)
    for (const i of [0, N - 1]) {
      const center = v.length / 3
      if (!path.inner) v.push(...framePoint(basis, stations[i].pt, offset))
      for (let j = 0; j < n; j++) {
        const u = i ? j : j + 1,
          w = i ? j + 1 : j
        if (path.inner) quad(ring(i, u), ring(i, w), ring(i, w, true), ring(i, u, true))
        else tri.push(center, ring(i, u), ring(i, w))
      }
    }
  return { numProp: 3, vertProperties: new Float32Array(v), triVerts: new Uint32Array(tri) }
}
