import type { Pose, Quaternion, Vec } from './assembly'

export const add = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
export const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
export const mul = (v: Vec, k: number): Vec => [k * v[0], k * v[1], k * v[2]]
export const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const cross = (a: Vec, b: Vec): Vec => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
export const unit = (v: Vec): Vec => mul(v, 1 / Math.hypot(...v))
export const axes: Vec[] = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
]
export const zero: Vec = [0, 0, 0]
export const fromView = ([x, y, z]: Vec): Vec => [x, -z, y]

export function rotate(q: Quaternion, v: Vec): Vec {
  const u: Vec = [q[0], q[1], q[2]]
  const t = mul(cross(u, v), 2)
  return add(add(v, mul(t, q[3])), cross(u, t))
}
export const pointAt = (pose: Pose, local: Vec): Vec => add(rotate(pose.rotation, local), pose.position)
export function qMultiply(a: Quaternion, b: Quaternion): Quaternion {
  const u: Vec = [a[0], a[1], a[2]],
    v: Vec = [b[0], b[1], b[2]]
  const xyz = add(cross(u, v), add(mul(u, b[3]), mul(v, a[3])))
  const w = a[3] * b[3] - dot(u, v)
  const inv = 1 / Math.hypot(...xyz, w)
  return [...mul(xyz, inv), w * inv]
}
export function qRotation(v: Vec): Quaternion {
  const angle = Math.hypot(...v)
  return angle < 1e-12 ? [0, 0, 0, 1] : [...mul(v, Math.sin(angle / 2) / angle), Math.cos(angle / 2)]
}
export function vectorAngle(a: Vec, b: Vec): Vec {
  const c = cross(a, b),
    length = Math.hypot(...c),
    angle = Math.atan2(length, dot(a, b))
  if (length > 1e-10) return mul(c, angle / length)
  if (angle < 1e-10) return zero
  return mul(unit(cross(a, Math.abs(a[0]) < 0.8 ? axes[0] : axes[1])), angle)
}
