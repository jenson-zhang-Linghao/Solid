import type { Feature } from './project'
import { framePoint } from './frame'
import { type ShellPlan } from './rib'
import { postPlan } from './post'
import { contours, type Pt } from './sketch'
import { stationMesh } from './spatialFeatures'
import { splineStations } from './splinePath'

export function pathRibPlan(f: Feature, host: Feature, shell: ShellPlan, post?: Feature, sink = 0) {
  if (shell.floor === undefined) throw Error('路径加强筋需要内底面')
  const { thickness, h } = f.p,
    { root, member } = f.ribPath!
  if (root >= h || h > shell.report.depth + 1e-7) throw Error('筋高超过内腔深度，或根部圆角超过筋高')
  const phase = post ? postPlan(post, host, shell) : undefined
  const anchor = phase?.points[member ?? 0]
  if (phase && !anchor) throw Error('关联安装柱位置已不存在')
  const { center, basis, floor } = shell,
    sign = host.face!.sign
  const control = f.ribPath!.path.map(([x, y]): Pt => [x + center[0], y + center[1]])
  if (anchor && phase) {
    if (h > post!.p.h) throw Error('连接安装柱时，筋高须小于或等于柱高')
    const [x, y] = control.at(-1)!
    const dx = x - anchor[0],
      dy = y - anchor[1],
      length = Math.hypot(dx, dy)
    const seat = (phase.outer + phase.mouth) / 2
    if (length <= seat + thickness / 2) throw Error('最后一个路径点已进入柱身，请将其移到柱外')
    control.push([anchor[0] + (dx * seat) / length, anchor[1] + (dy * seat) / length])
  }
  const dirs = control.slice(1).map((p, i): Pt => {
    const x = p[0] - control[i][0],
      y = p[1] - control[i][1],
      n = Math.hypot(x, y)
    if (n <= thickness / 2) throw Error('路径邻点间距不足，请延长直段')
    return [x / n, y / n]
  })
  const spline =
    f.ribPath!.curve === 'spline'
      ? splineStations(
          control.map(([x, y]) => [x, y, 0]),
          5,
        )
      : undefined
  const points = spline ? spline.map(({ center: [x, y] }): Pt => [x, y]) : control
  const footprint = (width: number) => {
    const side = (factor: number) =>
      points.map((p, i): Pt => {
        if (spline) {
          const [u, v] = spline[i].tangent
          return [p[0] - (v * width * factor) / 2, p[1] + (u * width * factor) / 2]
        }
        const a = dirs[Math.max(0, i - 1)],
          b = dirs[Math.min(i, dirs.length - 1)]
        const dot = a[0] * b[0] + a[1] * b[1]
        if (dot < -0.8) throw Error('加强筋路径存在尖锐折返')
        const factor2 = (width * factor) / (2 * (1 + dot))
        return [p[0] - (a[1] + b[1]) * factor2, p[1] + (a[0] + b[0]) * factor2]
      })
    const result = [...side(-1), ...side(1).reverse()]
    if (sign < 0) result.reverse()
    return result
  }
  const rings: { at: number; width: number }[] = [{ at: -sink, width: thickness + 2 * root }]
  if (sink) rings.push({ at: 0, width: thickness + 2 * root })
  if (root)
    for (let i = 1; i <= 12; i++) {
      const t = (i * Math.PI) / 24
      rings.push({ at: root * (1 - Math.cos(t)), width: thickness + 2 * root * (1 - Math.sin(t)) })
    }
  rings.push({ at: h, width: thickness })
  const rings2d = rings.map((r) => footprint(r.width))
  const foot = rings2d[0]
  const contour = contours({
    next: 2 * foot.length + 1,
    points: Object.fromEntries(foot.map((p, i) => [i + 1, p])),
    curves: foot.map((_, i) => ({
      id: i + 1 + foot.length,
      type: 'line',
      a: i + 1,
      b: ((i + 1) % foot.length) + 1,
    })),
    rules: [],
  })
  if (contour.error) throw Error('加强筋的偏移轮廓无效 · ' + contour.error)
  if (anchor && phase) {
    let inside = false
    for (const [i, a] of foot.entries()) {
      const b = foot[(i + 1) % foot.length]
      const u = b[0] - a[0],
        v = b[1] - a[1]
      const x = anchor[0] - a[0],
        y = anchor[1] - a[1]
      const t = Math.max(0, Math.min(1, (x * u + y * v) / (u * u + v * v)))
      if (Math.hypot(x - t * u, y - t * v) < phase.mouth + 1e-6)
        throw Error('加强筋路径经过关联柱的孔口，请调整路径')
      if (a[1] > anchor[1] !== b[1] > anchor[1] && x < (u * y) / v) inside = !inside
    }
    if (inside) throw Error('加强筋围住了关联柱的孔口，请调整路径')
  }
  const world = rings2d.map((ring, i) => ring.map((pt) => framePoint(basis, pt, floor + sign * rings[i].at)))
  const mesh = stationMesh(
    world,
    rings2d[0].map(([x, y]) => [x, sign * y]),
    rings2d.at(-1)!.map(([x, y]) => [x, sign * y]),
  )
  return { mesh, anchor, radius: phase?.mouth, floor, sign, basis, foot }
}
