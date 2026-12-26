import { planeFrame, framePoint, projectPoint, type Frame } from './frame'
import type { Mat4, Vec3 } from 'manifold-3d'
import type { Pt, Sketch } from './sketch'
import type { Feature } from './project'
import type { Face } from './topology'
import { holeDiameter } from './solidFeatures'

export const localPoint = (plane: number, p: number[]): Pt => projectPoint(planeFrame(plane), p)

export function axisLine(s: Sketch, id: number | undefined) {
  const line = s.curves.find((e) => e.type === 'line' && e.construction && e.id === id)
  if (!line) throw Error('请在源草图中新建一条构造直线并指定为旋转轴')
  const a = s.points[line.a],
    b = s.points[line.b!]
  const length = Math.hypot(b[0] - a[0], b[1] - a[1])
  if (length < 1e-6) throw Error('旋转轴长度为零')
  const dir: Pt = [(b[0] - a[0]) / length, (b[1] - a[1]) / length]
  return { a, dir }
}
export function revolveFrame(s: Sketch, id: number | undefined, paths: Pt[][], basis: Frame, offset: number) {
  const {
    a,
    dir: [u, v],
  } = axisLine(s, id)
  let side = 0
  const profile = paths.map((path) =>
    path.map(([x, y]): Pt => {
      const r = (x - a[0]) * v - (y - a[1]) * u,
        z = (x - a[0]) * u + (y - a[1]) * v
      if (Math.abs(r) < 1e-7) return [0, z]
      if (side && Math.sign(r) !== side) throw Error('轮廓跨越旋转轴，请将轮廓放在轴的同一侧')
      side = Math.sign(r)
      return [Math.abs(r), z]
    }),
  )
  if (!side) throw Error('旋转轮廓无效')
  // X points from the axis to the profile. Y = axis × X.
  const matrix: Mat4 = [
    ...framePoint(basis, [v * side, -u * side], 0),
    0,
    ...framePoint(basis, [0, 0], -side),
    0,
    ...framePoint(basis, [u, v], 0),
    0,
    ...framePoint(basis, a, offset),
    1,
  ]
  return { profile, matrix }
}

export function checkMouth(face: Face, pos: Float32Array, p: Feature['p'], tap?: number) {
  const { x, y, plane } = p
  const r = (tap ?? (p.form === 1 ? p.diameter : p.head)) / 2
  const basis = face.basis ?? planeFrame(plane)
  const uv = (i: number) => projectPoint(basis, [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]])
  let inside = false
  for (const edge of face.edges)
    for (const [a, b] of edge.segments) {
      const [ax, ay] = uv(a),
        [bx, by] = uv(b),
        dx = bx - ax,
        dy = by - ay
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)))
      if (Math.hypot(x - ax - t * dx, y - ay - t * dy) <= r + 1e-6)
        throw Error('孔口碰到面边界，请移动孔心或减小直径')
      if (ay > y !== by > y && x < ax + (dx * (y - ay)) / dy) inside = !inside
    }
  if (!inside) throw Error('孔心不在所选支撑面上')
}
// The depth of a 90° countersink is the radial change, measured from the entry face.
export function recessDepth(form: number, bore: number, head: number, depth: number) {
  return form === 1 ? 0 : form === 2 ? depth : (head - bore) / 2
}
export function drillDimensions(f: Feature, offset: number, min: number[], max: number[], basis?: Frame) {
  const { diameter, form, plane, h, head, depth } = f.p
  const sign = f.face!.sign
  const k = [1, 2, 0][plane]
  const limit = basis
    ? basis.n.reduce((sum, v, i) => sum + v * (v * sign > 0 ? min[i] : max[i]), 0)
    : plane === 0
      ? sign > 0
        ? -max[k]
        : -min[k]
      : sign > 0
        ? min[k]
        : max[k]
  const span = sign * (offset - limit)
  const length = f.through ? span + 1 : h
  const shoulder = recessDepth(form, diameter, head, depth)
  if (form !== 1 && head <= diameter) throw Error('沉孔直径必须大于孔径')
  const available = Math.min(span, length)
  if (shoulder >= available)
    throw Error(`${f.name} · 沉孔深度必须小于孔深和实体厚度（可用深度 ${+available.toFixed(3)} mm）`)
  if (!f.through && h >= span) throw Error('盲孔过深，请缩短深度或改用贯穿全部')
  return { length, shoulder, r: holeDiameter(f) / 2, outer: head / 2, sign }
}
