import { placement, type Feature } from './project'
import { planeFrame, toView, framePoint, type Frame } from './frame'
import { cross, dot, plus, scale } from './solidFeatures'
import { surfaceKey, type Face } from './topology'
import type { Pt } from './sketch'
import type { Vec3 } from 'manifold-3d'

type CutPlane = { n: Vec3; offset: number }
export type ExtrusionRange = { start: number; depth: number; clip?: CutPlane }
type Stock = { pos: Float32Array; index: Uint32Array }
const tolerance = 1e-5

// A flat termination requires the first hit to have the same height across the profile.
function nextPlane(stock: Stock, basis: Frame, offset: number, sign: number, paths: Pt[][]) {
  const normal = toView(basis.n)
  const u = toView(basis.u),
    v = toView(basis.v)
  const { pos, index } = stock
  const uvh = new Float64Array(pos.length)
  for (let i = 0; i < pos.length; i += 3) {
    const p: [number, number, number] = [pos[i], pos[i + 1], pos[i + 2]]
    uvh[i] = dot(u, p)
    uvh[i + 1] = dot(v, p)
    uvh[i + 2] = sign * (dot(normal, p) - offset)
  }
  const samples = paths.flatMap((path) =>
    path.filter((_, i) => i % Math.max(1, Math.floor(path.length / 48)) === 0),
  )
  let plane: CutPlane | undefined
  for (const [x, y] of samples) {
    let nearest = Infinity
    let triangle = -1
    for (let i = 0; i < index.length; i += 3) {
      const a = index[i] * 3,
        b = index[i + 1] * 3,
        c = index[i + 2] * 3
      const dx = x - uvh[a],
        dy = y - uvh[a + 1]
      const ux = uvh[b] - uvh[a],
        uy = uvh[b + 1] - uvh[a + 1],
        vx = uvh[c] - uvh[a],
        vy = uvh[c + 1] - uvh[a + 1]
      const determinant = ux * vy - uy * vx
      if (Math.abs(determinant) <= 1e-12) continue
      const s = (dx * vy - dy * vx) / determinant,
        t = (ux * dy - uy * dx) / determinant
      if (s < -tolerance || t < -tolerance || s + t > 1 + tolerance) continue
      const h = uvh[a + 2] * (1 - s - t) + uvh[b + 2] * s + uvh[c + 2] * t
      if (h > tolerance && h < nearest) {
        nearest = h
        triangle = i
      }
    }
    if (triangle < 0) throw Error('沿轮廓方向找不到下一面')
    if (!plane) {
      const vertex = (i: number): Vec3 => [pos[i * 3], -pos[i * 3 + 2], pos[i * 3 + 1]]
      const a = vertex(index[triangle]),
        b = vertex(index[triangle + 1]),
        c = vertex(index[triangle + 2])
      const axis = cross(plus(b, scale(a, -1)), plus(c, scale(a, -1)))
      const n = scale(axis, 1 / Math.hypot(...axis))
      plane = { n, offset: dot(n, a) }
    }
    if (Math.abs(dot(plane.n, framePoint(basis, [x, y], offset + sign * nearest)) - plane.offset) > tolerance)
      throw Error('轮廓没有共同的平面终点，请改选指定面或给定深度')
  }
  if (!plane) throw Error('没有可计算的闭环')
  return plane
}

export function resolveExtrusion(
  f: Feature,
  basis: Frame,
  offset: number,
  paths: Pt[][],
  fs: Feature[],
  stock?: Stock,
  findSurface?: (key: string) => Face | undefined,
): ExtrusionRange {
  const sign = f.reverse ? -1 : 1
  const end = f.extrusion
  let depth = f.p.h
  let plane: CutPlane | undefined
  let clip: CutPlane | undefined
  if (end?.kind === 'twoSides')
    return { start: offset - (sign > 0 ? end.back : depth), depth: depth + end.back }
  if (end?.kind === 'next') {
    if (!stock) throw Error('到下一面需要已有实体')
    plane = nextPlane(stock, basis, offset, sign, paths)
  } else if (end?.kind === 'face' || end?.kind === 'datum') {
    const datum = end.kind === 'datum' ? fs.find((p) => p.id === end.id) : undefined
    const face = end.kind === 'face' ? findSurface?.(surfaceKey(end.face, end.plane)) : undefined
    if (!datum && !face) throw Error('指定终止面已消失或分裂，请重选')
    const frame = datum
      ? placement(datum, fs)
      : {
          basis: face!.basis ?? planeFrame(end.kind === 'face' ? end.plane : 1),
          offset: face!.offset,
        }
    plane = { n: frame.basis.n, offset: frame.offset }
  }
  if (plane) {
    const normal = dot(basis.n, plane.n)
    if (Math.abs(normal) < 1e-4) throw Error('拉伸方向与终止面平行或接近平行')
    const projection = (xy: Pt) =>
      (sign * (plane!.offset - dot(plane!.n, framePoint(basis, xy, offset)))) / normal
    if (Math.abs(normal) >= 1 - 1e-12) depth = projection([0, 0])
    else {
      const points = paths.flat()
      const x = points.map((p) => p[0]),
        y = points.map((p) => p[1])
      // The rectangular envelope makes the tool long enough for all edges before trimming.
      const lower = [Math.min(...x) - 0.05, Math.min(...y) - 0.05]
      const upper = [Math.max(...x) + 0.05, Math.max(...y) + 0.05]
      if (points.some((p) => projection(p) <= tolerance)) throw Error('终止面穿过起始轮廓，无法生成单侧拉伸')
      depth = Math.max(
        ...[lower[0], upper[0]].flatMap((u) => [lower[1], upper[1]].map((v) => projection([u, v]))),
      )
      const keep = -Math.sign(normal * sign)
      clip = { n: scale(plane.n, keep), offset: plane.offset * keep }
    }
  }
  if (!(depth > tolerance)) throw Error('终止面位于拉伸的反方向或与起点重合')
  return { start: offset - (sign < 0 ? depth : 0), depth, ...(clip ? { clip } : {}) }
}

export function guideDirection(sketch: Feature, line: number, basis: Frame, offset: number) {
  const segment = sketch.sketch!.curves.find((c) => c.id === line && c.type === 'line' && c.construction)
  if (!segment) throw Error('方向构造线已失效，请重选')
  const a = sketch.sketch!.points[segment.a],
    b = sketch.sketch!.points[segment.b!]
  const x = b[0] - a[0],
    y = b[1] - a[1]
  return {
    axis: scale(plus(scale(basis.u, x), scale(basis.v, y)), 1 / Math.hypot(x, y)),
    origin: framePoint(basis, a, offset),
  }
}
