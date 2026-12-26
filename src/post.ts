import type { Vec3 } from 'manifold-3d'
import type { Feature } from './project'
import type { FloorEdge, ShellPlan } from './rib'
import type { ShellReport } from './shell'
import type { Pt } from './sketch'
import { recessDepth } from './operations'

export function postCenters(p: Feature['p'], shell: ShellReport): Pt[] {
  const [width, length] = shell.taper?.far ?? [shell.width, shell.length]
  if (p.layout === 1) return [[p.x, p.y]]
  const x = width / 2 - p.x,
    y = length / 2 - p.y
  return [
    [x, y],
    [-x, y],
    [-x, -y],
    [x, -y],
  ]
}

// A vertical post must clear the narrowest section between its foot and top.
export function postGap([x, y]: Pt, p: Feature['p'], shell: ShellReport) {
  const [w, d] = shell.taper?.far ?? [shell.width, shell.length]
  const t = Math.min(1, p.h / shell.depth)
  const a = (w + Math.min(0, shell.width - w) * t) / 2
  const b = (d + Math.min(0, shell.length - d) * t) / 2
  const r = p.diameter / 2
  if (shell.circular) return a - Math.hypot(x, y) - r
  let gap = Math.min(a - Math.abs(x), b - Math.abs(y))
  shell.radii.forEach((radius, i) => {
    const u = (i === 0 || i === 3 ? x : -x) - a + radius
    const v = (i < 2 ? y : -y) - b + radius
    if (u > 0 && v > 0) gap = Math.min(gap, radius - Math.hypot(u, v))
  })
  return gap - r
}
export function postHits([x, y]: Pt, r: number, edge: FloorEdge) {
  let inside = false
  const touches = edge.segments.some(([x1, y1, x2, y2]) => {
    if (edge.closed && y1 > y !== y2 > y && x < x1 + ((x2 - x1) * (y - y1)) / (y2 - y1)) inside = !inside
    const dx = x2 - x1,
      dy = y2 - y1
    const t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy || 1)))
    return Math.hypot(x1 + t * dx - x, y1 + t * dy - y) <= r + 1e-5
  })
  return touches || inside
}

export function postPlan(f: Feature, host: Feature, plan: ShellPlan) {
  const { basis, floor, report: shell, center } = plan
  const { h, diameter, bore, depth, layout, x, y } = f.p
  const fail = (msg: string) => Error(f.name + ' · ' + msg)
  if (floor === undefined) throw fail('安装柱需要单端开口的壳体')
  if (h > shell.depth) throw fail('柱高不能超过内腔深度 ' + +shell.depth.toFixed(3) + ' mm')
  if (shell.circular && layout === 4) throw fail('四角布局需要矩形壳体')
  const total = h + shell.bottom,
    length = f.through ? total : depth
  if (!f.through && depth >= total - 1e-6)
    throw fail('盲孔深度须小于 ' + +total.toFixed(3) + ' mm，或改为贯穿底板')
  const form = f.p.form ?? 1
  const shoulder = recessDepth(form, bore, f.p.head, f.p.recess)
  if (shoulder >= length - 1e-6) throw fail('沉孔深度须小于孔的总深度 ' + +length.toFixed(3) + ' mm')
  const positions = postCenters(f.p, shell)
  const [u, v] = positions[0]
  const outer = diameter / 2,
    inner = bore / 2
  const mouth = form === 1 ? inner : f.p.head / 2
  if (layout === 4 && (x <= 0 || y <= 0 || u <= outer + 1e-6 || v <= outer + 1e-6))
    throw fail('边距不合适，四角柱重叠或超出内底面')
  const gap = Math.min(...positions.map((pt) => postGap(pt, f.p, shell)))
  if (gap <= 1e-6) throw fail('安装柱碰到内壁或内圆角，请移动柱心或减小外径')
  if (gap - (f.rootRadius ?? 0) <= 1e-6) throw fail('柱根圆角碰到内壁或内圆角，请调整位置或尺寸')
  if ((f.rootRadius ?? 0) >= h) throw fail('柱根圆角须小于柱高')
  const points = positions.map(([x, y]): Pt => [center[0] + x, center[1] + y])
  const sign = host.face!.sign
  const start = sign > 0 ? floor : floor - h
  const top = floor + sign * h
  // Overshoot both open ends, but preserve the exact depth of a blind hole.
  const extra = f.through ? 1 : 0
  const cutStart = sign > 0 ? floor + h - length - extra : floor - h - 1
  const cutHeight = length + extra + 1
  const scale = Math.PI * positions.length
  const added = scale * outer ** 2 * h
  // Replace the top portion of the straight bore with a cylinder or frustum.
  const entry = form === 3 ? (mouth ** 2 + mouth * inner + inner ** 2) / 3 : mouth ** 2
  const removed = scale * (inner ** 2 * (length - shoulder) + entry * shoulder)
  const side = basis.v[0] > 0 || basis.v[2] > 0 ? -1 : 1
  const section = { n: basis.v.map((c) => c * side) as Vec3, offset: points[0][1] * side }
  const info = {
    gap,
    wall: outer - mouth,
    shoulder,
    clearance: shell.depth - h,
    length,
    remaining: total - length,
    net: added - removed,
  }
  return {
    basis,
    positions,
    points,
    sign,
    floor,
    outer,
    inner,
    mouth,
    top,
    form,
    start,
    cutStart,
    cutHeight,
    added,
    removed,
    info,
    section,
  }
}
export type PostReport = ReturnType<typeof postPlan>['info']

// The root transition is tangent to the floor and to the column wall.
export function rootSection(outer: number, radius: number): Pt[] {
  const points: Pt[] = [[outer,0],[outer+radius,0]]
  for (let i=1;i<=24;i++) {
    const t=i*Math.PI/48
    points.push([outer+radius*(1-Math.sin(t)),radius*(1-Math.cos(t))])
  }
  return points
}
