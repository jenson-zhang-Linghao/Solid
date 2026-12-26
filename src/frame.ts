import type { Mat4, Vec3 } from 'manifold-3d'
import type { Pt } from './sketch'

// Coordinates here use the kernel convention (Z up). View coordinates are X,Z,-Y.
export type Frame = { u: Vec3; v: Vec3; n: Vec3 }
export const toView = ([x, y, z]: Vec3): Vec3 => [x, z, -y]
const clean = (x: number) => (Math.abs(x) < 1e-14 ? 0 : x)

export function planeFrame(plane: number, tilt = 0, azimuth = 0): Frame {
  const t = (tilt * Math.PI) / 180,
    a = (azimuth * Math.PI) / 180
  const c = Math.cos(t),
    s = Math.sin(t),
    x = Math.cos(a),
    y = Math.sin(a)
  const base = (u: number, v: number, n: number): Vec3 => {
    const p: Vec3 = plane === 1 ? [u, v, n] : plane === 0 ? [u, -n, v] : [n, u, v]
    return p.map(clean) as Vec3
  }
  // Rotate the whole basis about the in-plane axis (-sin(a),cos(a),0).
  // At zero inclination the UV frame is unchanged for every azimuth.
  return {
    u: base(1 + (c - 1) * x * x, (c - 1) * x * y, -s * x),
    v: base((c - 1) * x * y, 1 + (c - 1) * y * y, -s * y),
    n: base(s * x, s * y, c),
  }
}
export function framePoint({ u, v, n }: Frame, [x, y]: Pt, h: number): Vec3 {
  return [0, 1, 2].map((i) => u[i] * x + v[i] * y + n[i] * h) as Vec3
}
export function projectPoint({ u, v }: Frame, [x, y, z]: number[]): Pt {
  const dot = (d: Vec3) => d[0] * x - d[1] * z + d[2] * y
  return [dot(u), dot(v)]
}
export function frameMatrix(frame: Frame, xy: Pt, h: number): Mat4 {
  return [...frame.u, 0, ...frame.v, 0, ...frame.n, 0, ...framePoint(frame, xy, h), 1]
}
// Project the world bounding box on the tool normal, including negative axes.
export function throughRange({ n }: Frame, min: number[], max: number[], margin = 1) {
  let start = -margin,
    end = margin
  for (let i = 0; i < 3; i++) {
    const a = min[i] * n[i],
      b = max[i] * n[i]
    start += Math.min(a, b)
    end += Math.max(a, b)
  }
  return { start, depth: end - start }
}
