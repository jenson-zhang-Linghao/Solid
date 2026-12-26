import type { GuidedLoft, SpaceSweep, XYZ, EndCondition } from './advancedSpec'
import { add, axes, cross, dot, mul, qRotation, rotate, sub, unit, vectorAngle } from './assemblyMath'
import { framePoint, type Frame } from './frame'
import { triangulateShape } from './surfaceMesh'
import { contours, dist, type Pt, type Sketch } from './sketch'
import { placement, type Feature } from './project'
import { splineStations } from './splinePath'
import { segmentsTouch, simplePolygon } from './manufacturingMesh'

type Profile = { points: Pt[]; phase: number[]; center: Pt }
type Station = { center: XYZ; tangent: XYZ }
export type SurfaceMesh = {
  numProp: 3
  vertProperties: Float32Array
  triVerts: Uint32Array
  rings: XYZ[][]
  hollow?: boolean
}
export function spatialMesh(
  f: Feature,
  fs: Feature[],
  offsets: Record<number, number> = {},
  frames: Record<number, Frame> = {},
  resolved: Record<number, Sketch> = {},
) {
  if (f.spaceSweep) {
    const id = f.spaceSweep.sketch
    return spaceSweepMesh(
      f.spaceSweep,
      f.p.diameter,
      f.p.scale,
      f.p.bend,
      id === undefined ? undefined : (resolved[id] ?? fs.find((s) => s.id === id)!.sketch),
    )
  }
  const spec = f.guidedLoft!
  return guidedLoftMesh(
    spec,
    spec.sections.map((id) => {
      const sketch = fs.find((s) => s.id === id)!
      const placed = placement(sketch, fs)
      return {
        name: sketch.name,
        sketch: resolved[id] ?? sketch.sketch!,
        basis: frames[id] ?? placed.basis,
        offset: offsets[id] ?? placed.offset,
      }
    }),
  )
}
const near = 1e-6
const length = (a: XYZ) => Math.hypot(...a)
const mix = (a: XYZ, b: XYZ, t: number) => add(a, mul(sub(b, a), t))
function contains(outer: Pt[], [x, y]: Pt) {
  return outer.reduce((inside, a, i) => {
    const b = outer[(i + 1) % outer.length]
    return a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0] ? !inside : inside
  }, false)
}
function ringsTouch(a: Pt[], b: Pt[]) {
  return a.some((p, i) => b.some((q, j) => segmentsTouch(p, a[(i + 1) % a.length], q, b[(j + 1) % b.length])))
}
function checkOpenings(outer: Pt[], inner: Pt[][]) {
  inner.forEach((ring, i) => {
    simplePolygon(ring, '截面内环 ' + (i + 1))
    if (!contains(outer, ring[0]) || ringsTouch(outer, ring))
      throw Error('内环须完整位于外轮廓内，请调整引导线或缩小内环')
    for (const prior of inner.slice(0, i))
      if (contains(prior, ring[0]) || contains(ring, prior[0]) || ringsTouch(prior, ring))
        throw Error('内环 ' + (i + 1) + ' 与其他内环重叠、贴边或嵌套')
  })
}
function profile(sketch?: Sketch): { outer: Profile; inner: Profile[] } {
  if (!sketch)
    return {
      outer: makeProfile(
        Array.from({ length: 32 }, (_, i): Pt => [
          Math.cos((i * Math.PI) / 16),
          Math.sin((i * Math.PI) / 16),
        ]),
      ),
      inner: [],
    }
  const { loops, error } = contours(sketch)
  if (error || loops.length < 1 || loops.length > 5) throw Error(error || '请选择一个外轮廓和至多四个内环')
  const measure = (ring: Pt[]) =>
    Math.abs(
      ring.reduce((sum, [x, y], i) => {
        const [u, v] = ring[(i + 1) % ring.length]
        return sum + x * v - y * u
      }, 0),
    )
  const [outer, ...inner] = loops
    .map((loop) => makeProfile(loop.path))
    .sort((a, b) => measure(b.points) - measure(a.points))
  simplePolygon(outer.points, '截面外轮廓')
  checkOpenings(
    outer.points,
    inner.map((ring) => ring.points),
  )
  return { outer, inner }
}
function makeProfile(source: Pt[]): Profile {
  const points = source.slice()
  if (dist(points[0], points.at(-1)!) < near) points.pop()
  const lengths = points.map((p, i) => dist(p, points[(i + 1) % points.length]))
  const perimeter = lengths.reduce((a, b) => a + b, 0)
  const area = points.reduce((a, p, i) => {
    const q = points[(i + 1) % points.length]
    return a + p[0] * q[1] - p[1] * q[0]
  }, 0)
  if (points.length < 3 || Math.abs(area) < near) throw Error('截面面积不足')
  if (area < 0) return makeProfile([points[0], ...points.slice(1).reverse()])
  let u = 0
  const phase = lengths.map((l) => {
    const t = u
    u += l / perimeter
    return t
  })
  const center = points.reduce(
    (s, p, i) => {
      const q = points[(i + 1) % points.length]
      const scalar = (p[0] * q[1] - p[1] * q[0]) / (3 * area)
      return [s[0] + (p[0] + q[0]) * scalar, s[1] + (p[1] + q[1]) * scalar] as Pt
    },
    [0, 0] as Pt,
  )
  return { points, phase, center }
}
function lowerIndex(xs: number[], t: number) {
  let i = xs.length - 1
  while (i > 0 && xs[i] > t) i--
  return i
}
function sample(p: Profile, t: number): Pt {
  t = ((t % 1) + 1) % 1
  const i = lowerIndex(p.phase, t)
  const q = p.points[(i + 1) % p.points.length]
  const k = (t - p.phase[i]) / ((p.phase[i + 1] ?? 1) - p.phase[i])
  return [p.points[i][0] + (q[0] - p.points[i][0]) * k, p.points[i][1] + (q[1] - p.points[i][1]) * k]
}
function samples(profiles: Profile[]) {
  // Preserve the actual polygon corners and discretise curved spans on a common seam.
  const result = Array.from({ length: 32 }, (_, i) => i / 32)
  for (const { points, phase } of profiles)
    points.forEach((p, i) => {
      const a = points[(i + points.length - 1) % points.length],
        b = points[(i + 1) % points.length]
      const cos = ((p[0] - a[0]) * (b[0] - p[0]) + (p[1] - a[1]) * (b[1] - p[1])) / (dist(a, p) * dist(p, b))
      if (cos < 0.98) result.push(phase[i])
    })
  const sorted = result
    .map((t) => (Math.abs(t - 0.5) < 1e-5 ? 0.5 : t))
    .sort((a, b) => a - b)
    .filter((t, i, all) => !i || t - all[i - 1] > 1e-5)
  if (sorted.length > 144) throw Error('截面角点过多，请简化轮廓')
  return sorted
}
export function stationMesh(
  rings: XYZ[][],
  first: Pt[],
  last: Pt[],
  inner: { rings: XYZ[][]; first: Pt[]; last: Pt[] }[] = [],
): SurfaceMesh {
  const count = rings[0].length
  const indices: number[] = []
  const wall = (width: number, start: number, invert: boolean) => {
    for (let k = 1; k < rings.length; k++)
      for (let i = 0; i < width; i++) {
        const a = start + (k - 1) * width + i
        const b = start + (k - 1) * width + ((i + 1) % width)
        if (invert) indices.push(a, b + width, b, a, a + width, b + width)
        else indices.push(a, b, b + width, a, b + width, a + width)
      }
  }
  wall(count, 0, false)
  let start = count * rings.length
  const blocks = inner.map((opening) => {
    const width = opening.first.length
    const from = start
    wall(width, from, true)
    start += width * rings.length
    return { width, from }
  })
  const cap = (pts: Pt[], side: 'first' | 'last', k: number) => {
    const boundary = Array.from({ length: count }, (_, i) => k * count + i)
    for (const { width, from } of blocks) for (let i = 0; i < width; i++) boundary.push(from + k * width + i)
    for (const triangle of triangulateShape(
      pts,
      inner.map((ring) => ring[side]),
    ))
      indices.push(...(k ? triangle : triangle.reverse()).map((i) => boundary[i]))
  }
  cap(first, 'first', 0)
  cap(last, 'last', rings.length - 1)
  return {
    numProp: 3,
    vertProperties: new Float32Array([...rings, ...inner.flatMap((ring) => ring.rings)].flat(2)),
    triVerts: new Uint32Array(indices),
    rings,
    hollow: inner.length > 0,
  }
}

// Circular blends in 3D, retaining a straight portion on each original leg.
export function pathStations(path: XYZ[], bend: number): Station[] {
  const tangents = path.slice(1).map((p, i) => sub(p, path[i]))
  const lengths = tangents.map(length)
  if (lengths.some((d) => d < 0.001)) throw Error('路径有重复点或间距小于 0.001 mm')
  const dirs = tangents.map(unit),
    stations: Station[] = [{ center: path[0], tangent: dirs[0] }]
  let lastTrim = 0
  for (let i = 1; i < path.length - 1; i++) {
    const a = dirs[i - 1],
      b = dirs[i]
    const turn = vectorAngle(a, b),
      angle = length(turn)
    if (angle < near) continue
    if (angle >= Math.PI - near) throw Error('路径在节点 ' + (i + 1) + ' 折返')
    const trim = bend * Math.tan(angle / 2)
    if (lastTrim + trim >= lengths[i - 1] - near || trim >= lengths[i] - near)
      throw Error('节点 ' + (i + 1) + ' 的直段不足以放置弯曲半径')
    const start = sub(path[i], mul(a, trim)),
      normal = unit(turn)
    const center = add(start, mul(cross(normal, a), bend))
    const count = Math.max(2, Math.ceil(angle / (Math.PI / 18)))
    for (let j = 0; j <= count; j++) {
      const q = qRotation(mul(turn, j / count))
      stations.push({ center: add(center, rotate(q, sub(start, center))), tangent: rotate(q, a) })
    }
    lastTrim = trim
  }
  stations.push({ center: path.at(-1)!, tangent: dirs.at(-1)! })
  return stations
}
function segmentDistance(p: XYZ, q: XYZ, a: XYZ, b: XYZ) {
  const u = sub(q, p),
    v = sub(b, a),
    w = sub(p, a),
    U = dot(u, u),
    V = dot(v, v),
    D = dot(u, v)
  const d = dot(u, w),
    e = dot(v, w),
    determinant = U * V - D * D
  const clamp = (x: number) => Math.max(0, Math.min(1, x))
  const s = determinant > 1e-12 ? clamp((D * e - V * d) / determinant) : 0
  const t = clamp((e + s * D) / V)
  return length(sub(add(w, mul(u, clamp((t * D - d) / U))), mul(v, t)))
}
export function spaceSweepMesh(
  spec: SpaceSweep,
  startSize: number,
  endScale: number,
  bend: number,
  sketch?: Sketch,
) {
  const { outer: p, inner } = profile(sketch),
    profilePoints = samples([p]).map((t): Pt => {
      const [x, y] = sample(p, t)
      return sketch ? [x - p.center[0], y - p.center[1]] : [(x * startSize) / 2, (y * startSize) / 2]
    })
  const radius = Math.max(...profilePoints.map((v) => Math.hypot(...v))) * Math.max(1, endScale)
  const stations = spec.curve === 'spline' ? splineStations(spec.path) : pathStations(spec.path, bend)
  if (spec.curve === 'spline') {
    for (let i = 1; i < stations.length; i++) {
      const before = stations[i - 1],
        after = stations[i]
      const turn = length(vectorAngle(before.tangent, after.tangent))
      if (length(sub(before.center, after.center)) < (radius + near) * 2 * Math.sin(turn / 2))
        throw Error('样条路径局部曲率半径小于截面外接半径')
    }
  } else if (stations.length > 2 && bend <= radius + near) throw Error('弯曲半径必须大于最大截面外接半径')
  const chain = stations.map((v) => v.center)
  const offsets = [0]
  chain.slice(1).forEach((p, i) => offsets.push(offsets[i] + length(sub(p, chain[i]))))
  for (let i = 0; i < chain.length - 1; i++)
    for (let j = i + 2; j < chain.length - 1; j++) {
      if (offsets[j] - offsets[i + 1] < Math.PI * radius) continue
      if (segmentDistance(chain[i], chain[i + 1], chain[j], chain[j + 1]) < 2 * radius - near)
        throw Error('路径第 ' + (i + 1) + ' 与第 ' + (j + 1) + ' 段的截面可能自交，请减小截面或拉开路径')
    }
  const n = stations[0].tangent
  const seed = axes.find((a) => Math.abs(dot(a, n)) < 0.75)!
  let u = unit(cross(seed, n)),
    prior = n
  const last = profilePoints.map(([x, y]): Pt => [x * endScale, y * endScale])
  const insidePoints = inner.map((opening) =>
    samples([opening]).map((t): Pt => {
      const [x, y] = sample(opening, t)
      return [x - p.center[0], y - p.center[1]]
    }),
  )
  if (spec.wall) insidePoints.push(profilePoints)
  const openings = insidePoints.map(() => ({ rings: [] as XYZ[][], caps: [] as Pt[][] }))
  const rings = stations.map(({ center, tangent }, i) => {
    u = rotate(qRotation(vectorAngle(prior, tangent)), u)
    prior = tangent
    const v = cross(tangent, u)
    const k = 1 + ((endScale - 1) * offsets[i]) / offsets.at(-1)!
    const world = ([x, y]: Pt) => add(center, add(mul(u, x), mul(v, y)))
    const scale = (points: Pt[], factor: number) => points.map(([x, y]): Pt => [x * factor, y * factor])
    openings.forEach(({ caps, rings }, j) => {
      const cap = scale(insidePoints[j], spec.wall ? k - (2 * spec.wall) / startSize : k)
      caps.push(cap)
      rings.push(cap.map(world))
    })
    return scale(profilePoints, k).map(world)
  })
  return stationMesh(
    rings,
    profilePoints,
    last,
    openings.map(({ rings, caps }) => ({ rings, first: caps[0], last: caps.at(-1)! })),
  )
}

type SketchPlane = { name: string; sketch: Sketch; basis: Frame; offset: number }
const smooth = (t: number, condition: EndCondition) =>
  condition === 1 ? t * t * (3 - 2 * t) : condition === 2 ? t ** 3 * (10 - 15 * t + 6 * t * t) : t
function atDistance(path: XYZ[], lengths: number[], distance: number) {
  const i = Math.min(path.length - 2, Math.max(0, lowerIndex(lengths, distance)))
  return mix(path[i], path[i + 1], (distance - lengths[i]) / (lengths[i + 1] - lengths[i]))
}
function guideSeam(p: Profile, anchor: Pt) {
  let best = { gap: Infinity, index: 0, at: anchor, weight: 0 }
  p.points.forEach((a, i) => {
    const b = p.points[(i + 1) % p.points.length]
    const u = b[0] - a[0],
      v = b[1] - a[1]
    const weight = Math.max(
      0,
      Math.min(1, ((anchor[0] - a[0]) * u + (anchor[1] - a[1]) * v) / (u * u + v * v)),
    )
    const at: Pt = [a[0] + u * weight, a[1] + v * weight]
    const gap = dist(anchor, at)
    if (gap < best.gap) best = { gap, index: i, at, weight }
  })
  if (best.gap > 0.015) throw Error('引导线未通过截面外轮廓')
  return best
}

export function guidedLoftMesh(spec: GuidedLoft, planes: SketchPlane[]) {
  const guides = [spec.guide, spec.secondGuide].flatMap((path) => {
    if (!path) return []
    const steps = [0]
    path.slice(1).forEach((p, i) => {
      const size = length(sub(p, path[i]))
      if (size < 0.001) throw Error('引导线含重复点')
      steps.push(steps.at(-1)! + size)
    })
    return [{ path, steps, hits: [] as number[] }]
  })
  const profiles = planes.map((d) => {
    try {
      return profile(d.sketch)
    } catch (e) {
      throw Error(d.name + ' · ' + (e as Error).message)
    }
  })
  const count = profiles[0].inner.length
  if (profiles.some((p) => p.inner.length !== count)) throw Error('各截面的内环数量必须一致')
  const centers = planes.map((d, i) => framePoint(d.basis, profiles[i].outer.center, d.offset))
  const along = unit(sub(centers.at(-1)!, centers[0]))
  if (!along.every(Number.isFinite)) throw Error('起止截面中心重合')
  const stations = planes.map(({ basis, offset, name }, i) => {
    const sign = Math.sign(dot(basis.n, along))
    if (Math.abs(dot(basis.n, along)) < 0.12) throw Error(name + ' · 截面几乎平行于放样方向')
    if (i && dot(sub(centers[i], centers[i - 1]), along) < 0.001) throw Error(name + ' · 截面顺序折返')
    const frame = { u: basis.u, v: mul(basis.v, sign), n: mul(basis.n, sign) }
    const frameOffset = offset * sign
    const orient = (p: Profile) => (sign < 0 ? makeProfile(p.points.map(([x, y]) => [x, -y])) : p)
    let outer = orient(profiles[i].outer)
    const inner = profiles[i].inner
      .map(orient)
      .sort((a, b) =>
        Math.abs(a.center[0] - b.center[0]) > 1e-6 ? a.center[0] - b.center[0] : a.center[1] - b.center[1],
      )
    const anchors = guides.map(({ path, steps, hits }, index) => {
      const fail = (why: string) => Error(name + ' · 引导线 ' + (index + 1) + ' · ' + why)
      const crossings: number[] = []
      for (let j = 0; j < path.length - 1; j++) {
        const a = dot(basis.n, path[j]) - offset,
          b = dot(basis.n, path[j + 1]) - offset
        if (Math.abs(a) < near && Math.abs(b) < near) throw fail('在截面内重合')
        if (Math.abs(a) < near) crossings.push(steps[j])
        if (a * b < 0 && Math.abs(a) >= near && Math.abs(b) >= near)
          crossings.push(steps[j] + ((steps[j + 1] - steps[j]) * a) / (a - b))
      }
      if (Math.abs(dot(basis.n, path.at(-1)!) - offset) < near) crossings.push(steps.at(-1)!)
      const distance = crossings[0]
      if (crossings.length !== 1 || (i > 0 && distance <= hits[i - 1])) throw fail('须依次穿过各截面一次')
      if ((i === 0 && spec.start) || (i === planes.length - 1 && spec.end)) {
        const h = Math.min(1e-4, steps.at(-1)! / 10000)
        const a = atDistance(path, steps, i === 0 ? distance : Math.max(0, distance - h))
        const b = atDistance(path, steps, i === 0 ? Math.min(steps.at(-1)!, distance + h) : distance)
        if (dot(unit(sub(b, a)), frame.n) < 0.999999) throw fail('端部方向与所选相切或零曲率条件冲突')
      }
      hits.push(distance)
      const at = atDistance(path, steps, distance)
      return [dot(frame.u, at), dot(frame.v, at)] as Pt
    })
    if (anchors.length) {
      try {
        const seam = guideSeam(outer, anchors[0])
        const ordered = [...outer.points.slice(seam.index + 1), ...outer.points.slice(0, seam.index + 1)]
        outer = makeProfile([seam.at, ...ordered.filter((q) => dist(q, seam.at) > near)])
        if (anchors[1]) {
          const next = guideSeam(outer, anchors[1])
          const t =
            outer.phase[next.index] +
            next.weight * ((outer.phase[next.index + 1] ?? 1) - outer.phase[next.index])
          if (t < 0.02 || t > 0.98) throw Error('两条引导线在截面上过近')
          const split = outer.points.slice()
          if (next.weight > near && next.weight < 1 - near) split.splice(next.index + 1, 0, next.at)
          outer = makeProfile(split)
          outer.phase = outer.phase.map((u) => (u < t ? (u * 0.5) / t : 0.5 + ((u - t) * 0.5) / (1 - t)))
        }
      } catch (e) {
        throw Error(name + ' · ' + (e as Error).message)
      }
    } else if (i && dot(planes[0].basis.u, basis.u) < -0.95) {
      const split = Math.floor(outer.points.length / 2)
      outer = makeProfile(outer.points.slice(split).concat(outer.points.slice(0, split)))
    }
    return { outer, inner, frame, offset: frameOffset }
  })
  const phase = samples(stations.map((s) => s.outer))
  const innerPhase = Array.from({ length: count }, (_, j) => samples(stations.map((s) => s.inner[j])))
  const caps = stations.map((s) => phase.map((t) => sample(s.outer, t)))
  const innerCaps = innerPhase.map((phase, j) => stations.map((s) => phase.map((t) => sample(s.inner[j], t))))
  const world = (pts: Pt[][]) =>
    pts.map((cap, i) => cap.map((xy) => framePoint(stations[i].frame, xy, stations[i].offset)))
  const rings = world(caps),
    inside = innerCaps.map(world)
  const out: XYZ[][] = [rings[0]],
    innerOut = inside.map((hole) => [hole[0]])
  const secondSeam = phase.indexOf(0.5)
  for (let k = 1; k < rings.length; k++) {
    const span = length(sub(centers[k], centers[k - 1]))
    const a = stations[k - 1].frame.n,
      b = stations[k].frame.n
    const start: EndCondition = k === 1 ? spec.start : 0
    const end: EndCondition = k === rings.length - 1 ? spec.end : 0
    const segments = start || end || guides.length ? 16 : 3
    const interpolate = (p: XYZ, q: XYZ, t: number): XYZ => {
      const d = sub(q, p),
        u = start ? mul(a, span) : d,
        v = end ? mul(b, span) : d
      const blend = Math.max(start, end) as EndCondition
      const h = smooth(t, blend)
      if (blend === 2)
        return add(
          mix(p, q, h),
          add(
            mul(u, t - 6 * t ** 3 + 8 * t ** 4 - 3 * t ** 5),
            mul(v, -4 * t ** 3 + 7 * t ** 4 - 3 * t ** 5),
          ),
        )
      if (blend === 1) return add(mix(p, q, h), add(mul(u, t * (1 - t) ** 2), mul(v, -t * t * (1 - t))))
      return mix(p, q, t)
    }
    const keys = Array.from({ length: segments }, (_, i) => (i + 1) / segments)
    for (const { steps, hits } of guides)
      keys.push(
        ...steps
          .filter((d) => d > hits[k - 1] + near && d < hits[k] - near)
          .map((d) => (d - hits[k - 1]) / (hits[k] - hits[k - 1])),
      )
    const times = keys
      .map((t) => (t > 1 - near ? 1 : t))
      .sort((a, b) => a - b)
      .filter((t, i, all) => !i || t - all[i - 1] > near)
    for (const t of times) {
      const deltas = guides.map(({ path, steps, hits }, i): XYZ => {
        if (t >= 1 - near) return [0, 0, 0]
        const j = i ? secondSeam : 0
        return sub(
          atDistance(path, steps, hits[k - 1] + (hits[k] - hits[k - 1]) * t),
          interpolate(rings[k - 1][j], rings[k][j], t),
        )
      })
      const offset = (phase: number): XYZ => {
        if (!deltas.length) return [0, 0, 0]
        if (deltas.length === 1) return deltas[0]
        return mix(deltas[0], deltas[1], phase < 0.5 ? 2 * phase : 2 * (1 - phase))
      }
      const ring = rings[k - 1].map((p, i) => add(interpolate(p, rings[k][i], t), offset(phase[i])))
      out.push(ring)
      const openings = inside.map((hole, j) => {
        const opening = hole[k - 1].map((p, i) => add(interpolate(p, hole[k][i], t), offset(0.25)))
        innerOut[j].push(opening)
        return opening
      })
      if (guides.length || openings.length) {
        const normal = unit(mix(a, b, t))
        const u = unit(
          cross(
            axes.find((axis) => Math.abs(dot(axis, normal)) < 0.75)!,
            normal,
          ),
        )
        const v = cross(normal, u)
        const flat = (p: XYZ): Pt => [dot(u, p), dot(v, p)]
        const wall = ring.map(flat)
        simplePolygon(wall, '放样截面')
        checkOpenings(
          wall,
          openings.map((opening) => opening.map(flat)),
        )
      }
    }
  }
  return stationMesh(
    out,
    caps[0],
    caps.at(-1)!,
    innerOut.map((rings, j) => ({ rings, first: innerCaps[j][0], last: innerCaps[j].at(-1)! })),
  )
}
