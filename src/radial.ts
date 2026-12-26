import type { Vec3 } from 'manifold-3d'
import type { Feature } from './project'
import type { Pt } from './sketch'
import type { FloorEdge, ShellPlan, RibReport } from './rib'
import type { ShellReport } from './shell'
import { framePoint } from './frame'

export const degrees = (a: number) => ((a % 360) + 360) % 360
export const centeredPost = (f: Feature) =>
  f.kind === 'mountPost' && f.p.layout === 1 && f.p.x === 0 && f.p.y === 0

export function radialSlots(source: Feature, post?: Feature) {
  // Resolve the radius only on working copies. The manual value survives unlinking.
  const f =
    post && source.postId === post.id ? { ...source, p: { ...source.p, inner: post.p.diameter / 2 } } : source
  const a = f.arcPattern
  if (!a) return [{ index: 1, skipped: false, member: f }]
  if (!Number.isInteger(a.count) || a.count < 2 || a.count > 32) return []
  const pitch = a.angle / (a.angle === 360 ? a.count : a.count - 1)
  return Array.from({ length: a.count }, (_, i) => {
    const member: Feature = {
      ...f,
      name: f.name + ' · 第 ' + (i + 1) + ' 位',
      arcPattern: undefined,
      p: { ...f.p, azimuth: degrees(f.p.azimuth + pitch * i) },
    }
    return { index: i + 1, skipped: a.skip.includes(i + 1), member }
  })
}
function direction(f: Feature): Pt {
  const t = (f.p.azimuth * Math.PI) / 180
  return [Math.cos(t), Math.sin(t)]
}

// At the outer edges of the strip the cylindrical end extends farther in.
function innerLimit(f: Feature) {
  const { inner, thickness } = f.p
  return f.postId === undefined ? inner : Math.sqrt(Math.max(0, inner ** 2 - (thickness / 2) ** 2))
}

// Clip a floor boundary segment to the forward strip. The back half of
// the same diameter and the central clearance must never cause a hit.
export function radialHit(edge: FloorEdge, f: Feature) {
  if (edge.owner === f.postId) return false
  const limit = innerLimit(f) - 1e-5
  const [c, s] = direction(f)
  const w = f.p.thickness / 2 + 1e-5
  return edge.segments.some(([x, y, u, v]) => {
    const a = x * c + y * s,
      b = u * c + v * s
    const l = y * c - x * s,
      r = v * c - u * s
    if (Math.max(a, b) < limit || Math.min(l, r) > w || Math.max(l, r) < -w) return false
    if (Math.abs(l - r) < 1e-10) return true
    const t1 = (-w - l) / (r - l),
      t2 = (w - l) / (r - l)
    const t = b > a ? Math.min(1, Math.max(t1, t2)) : Math.max(0, Math.min(t1, t2))
    return a + (b - a) * t >= limit
  })
}
export function radialSize(f: Feature, shell: ShellReport) {
  const base = (shell.taper?.far[0] ?? shell.width) / 2
  const top = base + ((shell.width / 2 - base) * f.p.h) / shell.depth
  return {
    base,
    top,
    outer: Math.max(base, top),
    fits:
      f.postId !== undefined
        ? f.p.thickness < 2 * f.p.inner && f.p.inner < Math.min(base, top) - 1e-5
        : Math.hypot(f.p.inner, f.p.thickness / 2) < Math.min(base, top) - 1e-5,
  }
}

// Test both pairs of local axes for a separating gap between the webs.
export function radialContact(a: Feature, b: Feature, shell: ShellReport) {
  const outer = radialSize({ ...a, p: { ...a.p, h: Math.min(a.p.h, b.p.h) } }, shell).outer
  const t = ((a.p.azimuth - b.p.azimuth) * Math.PI) / 180
  const c = Math.cos(t),
    s = Math.abs(Math.sin(t))
  const apart = (f: Feature, g: Feature) => {
    const halfWidth = g.p.thickness / 2
    return (
      Math.max(innerLimit(g) * c, outer * c) + halfWidth * s < innerLimit(f) - 1e-6 ||
      innerLimit(g) * s - Math.abs(c) * halfWidth > f.p.thickness / 2 + 1e-6
    )
  }
  return !apart(a, b) && !apart(b, a)
}

// Integrate the radial strip up to the circular chord at each height.
// The exact cross section is integral(sqrt(R²-y²)-inner, -t/2 ... t/2).
export function radialVolume(base: number, top: number, inner: number, t: number, h: number, linked = false) {
  const w = t / 2
  const strip = (r: number) => w * Math.sqrt(r * r - w * w) + r * r * Math.asin(w / r)
  const removed = linked ? strip(inner) : inner * t
  const area = (r: number) => strip(r) - removed
  if (base === top) return h * area(base)
  const n = 128
  let sum = area(base) + area(top)
  for (let i = 1; i < n; i++) sum += (i % 2 ? 4 : 2) * area(base + ((top - base) * i) / n)
  return (h * sum) / (3 * n)
}

export function radialPlan(f: Feature, shell: Feature, plan: ShellPlan, previous: Feature[]) {
  const { h, inner, thickness } = f.p
  const { floor, report, center } = plan
  const fail = (reason: string) => Error(f.name + ' · ' + reason)
  if (!report.circular || floor === undefined) throw fail('径向筋需要单端开口的圆形壳体')
  if (h > report.depth) throw fail('筋高不能超过内腔深度 ' + +report.depth.toFixed(4) + ' mm')
  const { base, top, outer, fits } = radialSize(f, report)
  const linked = f.postId !== undefined
  if (linked && thickness >= inner * 2) throw fail('筋厚须小于关联安装柱的外径')
  if (!fits) throw fail('内端半径或筋厚过大，请为圆形内壁留出空间')
  const clash = previous.find((other) => radialContact(f, other, report))
  if (clash) throw fail('与「' + clash.name + '」重叠或相切，请调整角度或筋厚')
  const [c, s] = direction(f)
  const { u, v, n } = plan.basis
  const basis = {
    u: u.map((x, i) => c * x + s * v[i]) as Vec3,
    v: v.map((x, i) => c * x - s * u[i]) as Vec3,
    n,
  }
  const cx = center[0] * c + center[1] * s,
    cy = center[1] * c - center[0] * s
  const sign = shell.face!.sign
  const start = sign > 0 ? floor : floor - h
  // Start inside the unbored cylinder. Both kernels trim this blank to the post.
  const from = linked ? 0 : inner
  const span = outer + 1 - from
  const dimensions: Pt = [span, thickness]
  const centerline: Pt = [cx + from + span / 2, cy]
  const origin = framePoint(basis, [cx + from, cy - thickness / 2], start)
  const side = basis.v[0] + basis.v[2] - basis.v[1] > 0 ? -1 : 1
  const section = { n: basis.v.map((x) => x * side) as Vec3, offset: cy * side }
  const info: RibReport = {
    base: base - inner,
    top: top - inner,
    clearance: report.depth - h,
    added: radialVolume(base, top, inner, thickness, h, linked),
    minOffset: 0,
    maxOffset: Math.min(base, top),
  }
  // Sample the center of the foot as well as testing its boundary.
  const width = Math.min(thickness, base - inner) / 2
  const footprint: Pt = [(base - inner) / 2, width]
  const probeCenter: Pt = [cx + (inner + base) / 2, cy]
  return { basis, centerline, origin, dimensions, section, sign, start, floor, info, footprint, probeCenter }
}
