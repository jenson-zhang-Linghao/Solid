import type { Vec3 } from 'manifold-3d'
import { framePoint, throughRange, type Frame } from './frame'
import { loftIds, placement, type Feature } from './project'
import { contours, dist, type Pt, type Sketch } from './sketch'

export type Section = {
  name: string
  center: Vec3
  round: boolean
  half: Pt
  inner?: Pt
}
export type Loft = {
  sections: Section[]
  distances: number[]
  a: Section
  b: Section
  basis: Frame
  height: number
  eccentricity: number
  inlet: number
  outlet: number
  mixed: boolean
  drawnBore: boolean
}
const eps = 1e-5
const dot = (a: Vec3, b: Vec3) => a.reduce((s, t, i) => s + t * b[i], 0)
const minus = (a: Vec3, b: Vec3) => a.map((v, i) => v - b[i]) as Vec3
const mul = (a: Vec3, k: number) => a.map((v) => v * k) as Vec3
const cross = ([x, y, z]: Vec3, [u, v, w]: Vec3): Vec3 => [y * w - z * v, z * u - x * w, x * v - y * u]
const add = (a: Vec3, b: Vec3) => a.map((v, i) => v + b[i]) as Vec3
const mix = (a: Vec3, b: Vec3, t: number) => add(a, mul(minus(b, a), t))

function readSection(name: string, s: Sketch, basis: Frame, h: number) {
  const curves = s.curves.filter((c) => !c.construction)
  const center = (p: Pt) => framePoint(basis, p, h)
  const bad = (message: string) => Error(name + ' · ' + message)
  if (!curves.length) throw bad('请绘制一个闭合截面')
  if (curves.every((c) => c.type === 'circle') && curves.length <= 2) {
    const [outer, bore] = curves.sort((a, b) => b.r! - a.r!)
    const r = outer.r!
    const section: Section = { name, round: true, half: [r, r], center: center(s.points[outer.a]) }
    if (bore) {
      if (dist(s.points[outer.a], s.points[bore.a]) > eps || r - bore.r! < eps)
        throw bad('内外圆须同心且半径不同')
      section.inner = [bore.r!, bore.r!]
    }
    return { section, basis }
  }
  const { loops, error } = contours(s)
  if (error) throw bad(error)
  if (loops.length !== 1 || curves.length !== 4 || curves.some((c) => c.type !== 'line'))
    throw bad('请选择圆、同心圆环或四条直线组成的矩形')
  const [a, b, c, d] = loops[0].path.map(center)
  const u = minus(b, a),
    v = minus(d, a),
    w = Math.hypot(...u),
    height = Math.hypot(...v)
  if (Math.abs(dot(u, v)) > 1e-7 * w * height || Math.hypot(...minus(minus(c, d), u)) > eps)
    throw bad('四边形必须是矩形')
  const section: Section = { name, round: false, half: [w / 2, height / 2], center: mix(a, c, 0.5) }
  return { section, basis, axis: mul(u, 1 / w) }
}

export function loftSection(
  f: Feature,
  fs: Feature[],
  offsets: Record<number, number> = {},
  resolved: Record<number, Sketch> = {},
) {
  if (f.face?.surface) throw Error(f.name + ' · 放样请使用可互相平行的基准面截面')
  const { basis, offset } = placement(f, fs)
  return readSection(f.name, resolved[f.id] ?? f.sketch!, basis, offsets[f.id] ?? offset)
}

// Sorting is an explicit edit. Rebuild never silently changes the order when
// a plane moves past its neighbour.
export function orderSections(
  ids: number[],
  fs: Feature[],
  offsets: Record<number, number> = {},
  resolved: Record<number, Sketch> = {},
) {
  const profiles = ids.map((id) => {
    const sketch = fs.find((f) => f.id === id)
    if (!sketch?.sketch) throw Error('请选择有效的截面草图')
    return { id, ...loftSection(sketch, fs, offsets, resolved) }
  })
  const normal = profiles[0].basis.n
  const height = (p: (typeof profiles)[number]) => dot(normal, p.section.center)
  const direction = height(profiles.at(-1)!) < height(profiles[0]) ? -1 : 1
  return profiles.sort((a, b) => direction * (height(a) - height(b))).map((p) => p.id)
}

// All sections share one frame and seam. Rectangles align by their sides
// regardless of the starting corner, sketch winding, or opposing normals.
export function loftPlan(
  f: Feature,
  fs: Feature[],
  offsets: Record<number, number> = {},
  resolved: Record<number, Sketch> = {},
): Loft {
  const profiles = loftIds(f).map((id) => {
    const sketch = fs.find((s) => s.id === id)
    if (!sketch?.sketch) throw Error('请选择有效的截面草图')
    return loftSection(sketch, fs, offsets, resolved)
  })
  const first = profiles[0]
  const sections = profiles.map((p) => p.section),
    a = sections[0],
    b = sections.at(-1)!
  for (const p of profiles) {
    if (Math.hypot(...cross(first.basis.n, p.basis.n)) > 1e-8)
      throw Error(p.section.name + ' · 所有截面必须位于平行平面上')
  }
  const diff = minus(b.center, a.center)
  const signed = dot(diff, first.basis.n),
    height = Math.abs(signed)
  if (height < 0.001 - 1e-9) throw Error('起止截面共面，请调整平面偏移，间距至少为 0.001 mm')
  const n = mul(first.basis.n, Math.sign(signed))
  const u = profiles.find((p) => p.axis)?.axis ?? first.basis.u,
    v = cross(n, u)
  const distances = sections.map((s) => dot(minus(s.center, a.center), n))
  for (const [i, p] of profiles.entries()) {
    const label = p.section.name + ' · '
    if (i > 0) {
      const gap = distances[i] - distances[i - 1]
      if (Math.abs(gap) < 0.001 - 1e-9) throw Error(label + '与上一截面共面或间距小于 0.001 mm')
      if (gap < 0) throw Error(label + '截面顺序折返，请按位置排序或调整平面偏移')
    }
    if (p.axis) {
      if (Math.abs(dot(u, p.axis)) < 1e-7) p.section.half = [p.section.half[1], p.section.half[0]]
      else if (Math.abs(dot(v, p.axis)) > 1e-7) throw Error(label + '矩形的对应边需互相平行')
    }
  }
  const { wall, inlet, outlet } = f.p
  const drawnBore = sections.some((s) => s.inner)
  if (drawnBore && sections.some((s) => !s.inner))
    throw Error('圆环放样需要每个截面都使用同心圆环，或改用单轮廓并指定壁厚')
  if (drawnBore && wall)
    throw Error(
      f.kind === 'loftCut'
        ? '圆环草图已定义内壁，请先选择整截面切除'
        : '圆环草图已定义内壁，请切换为实心以取消额外壁厚',
    )
  if (wall) {
    for (const section of sections) {
      if (wall >= Math.min(...section.half) - eps)
        throw Error(section.name + ' · 壁厚必须小于截面最小宽度的一半')
      section.inner = [section.half[0] - wall, section.half[1] - wall]
    }
  }
  return {
    sections,
    distances,
    a,
    b,
    height,
    inlet,
    outlet,
    basis: { u, v, n },
    drawnBore,
    mixed: sections.some((s) => s.round !== a.round),
    eccentricity: Math.hypot(dot(u, diff), dot(v, diff)),
  }
}
// Keep every design section fixed. Through cuts extend only the two
// constant-profile ends, beyond the current solid along the loft normal.
export function throughLoft(plan: Loft, min: number[], max: number[]): Loft {
  const { start, depth } = throughRange(plan.basis, min, max)
  const n = plan.basis.n
  const extra = (v: number) => (v > 1e-6 ? v : 0)
  return {
    ...plan,
    inlet: extra(dot(n, plan.a.center) - start),
    outlet: extra(start + depth - dot(n, plan.b.center)),
  }
}
// A longitudinal clipping plane contains the end centres and the axis.
// Stabilise its visible half when the user reverses the section sequence.
export function cutPlane(plan: Loft) {
  const span = minus(plan.b.center, plan.a.center)
  const side = cross(plan.basis.n, span)
  const normal = plan.eccentricity > eps ? mul(side, 1 / plan.eccentricity) : plan.basis.v
  const dominant = normal.reduce((a, b) => (Math.abs(a) > Math.abs(b) ? a : b))
  const n = dominant < 0 ? mul(normal, -1) : normal
  return { n, offset: dot(n, plan.a.center) }
}
export function extend(s: Section, basis: Frame, h: number): Section {
  return { ...s, center: add(s.center, mul(basis.n, h)) }
}
// The four quadrants of a circle match the four sides of a rectangle.
export function sectionPoint(s: Section, basis: Frame, t: number, inside = false): Vec3 {
  const [x, y] = inside ? s.inner! : s.half
  const theta = (t * Math.PI) / 2 - (3 * Math.PI) / 4
  let pt: Pt
  if (s.round) pt = [x * Math.cos(theta), y * Math.sin(theta)]
  else if (t < 1) pt = [x * (2 * t - 1), -y]
  else if (t < 2) pt = [x, y * (2 * t - 3)]
  else if (t < 3) pt = [x * (5 - 2 * t), y]
  else pt = [-x, y * (7 - 2 * t)]
  return add(s.center, framePoint(basis, pt, 0))
}
// Integrate the quadratic cross-sectional area of a ruled loft. Matching
// each side to a quarter circle introduces the mean cosine on [-π/4,π/4].
export function loftVolume(plan: Loft) {
  const { sections, distances, inlet, outlet } = plan
  const volume = (a: Section, b: Section, i: number, inside: boolean) => {
    const height = distances[i + 1] - distances[i]
    const [x, y] = inside ? a.inner! : a.half
    const [u, v] = inside ? b.inner! : b.half
    const start = a.round ? Math.PI * x * x : 4 * x * y
    const end = b.round ? Math.PI * u * u : 4 * u * v
    const mixed =
      a.round === b.round
        ? a.round
          ? 2 * Math.PI * x * u
          : 4 * (x * v + y * u)
        : ((8 * Math.SQRT2) / Math.PI) * (a.round ? x * (u + v) : u * (x + y))
    return (
      (i === 0 ? inlet * start : 0) +
      (i === sections.length - 2 ? outlet * end : 0) +
      (height * (2 * start + mixed + 2 * end)) / 6
    )
  }
  return sections.slice(1).reduce((sum, b, i) => {
    const a = sections[i]
    return sum + volume(a, b, i, false) - (a.inner ? volume(a, b, i, true) : 0)
  }, 0)
}

export function loftMesh(plan: Loft) {
  const { a, b, basis, sections, inlet, outlet } = plan
  const n = sections.some((s) => s.round) ? 192 : 4
  const stations = sections.slice()
  if (inlet) stations.unshift(extend(a, basis, -inlet))
  if (outlet) stations.push(extend(b, basis, outlet))
  // A joint has a single shared vertex ring, including at a change of
  // profile type. Only the two physical ends receive caps.
  const rings: [Section, Section, number, number][] = []
  for (let i = 0; i < stations.length - 1; i++) {
    const s = stations[i],
      e = stations[i + 1],
      steps = s.round !== e.round ? 24 : 1
    for (let k = 0; k < steps; k++) rings.push([s, e, k / steps, i])
  }
  const last = stations.at(-1)!
  rings.push([last, last, 0, stations.length - 1])
  const sideCount = 4 * (stations.length - 1)
  const v: number[] = [],
    tri: number[] = [],
    faceID: number[] = []
  const N = rings.length
  const index = (i: number, j: number, inner = false) => (inner ? N * n : 0) + n * i + (j % n)
  const quad = (a: number, b: number, c: number, d: number) => tri.push(a, b, c, a, c, d)
  for (const inside of a.inner ? [false, true] : [false]) {
    for (const [i, [s, e, t, stage]] of rings.entries()) {
      for (let j = 0; j < n; j++) {
        const point = (shape: Section) => sectionPoint(shape, basis, (4 * j) / n, inside)
        v.push(...mix(point(s), point(e), t))
        if (i === N - 1) continue
        const p = index(i, j, inside),
          q = index(i, j + 1, inside),
          r = index(i + 1, j + 1, inside),
          z = index(i + 1, j, inside)
        // Tag actual faces so tangent portions of a seam stay selectable.
        // Four IDs per stage cover the four sides of a rectangular profile.
        const round = s.round && e.round
        const patch = 1 + (inside ? sideCount : 0) + 4 * stage + (round ? 0 : Math.floor((4 * j) / n))
        faceID.push(patch, patch)
        if (inside) quad(p, z, r, q)
        else quad(p, q, r, z)
      }
    }
  }
  const capStart = tri.length
  for (const i of [0, N - 1]) {
    const center = v.length / 3
    if (!a.inner) v.push(...extend(i ? b : a, basis, i ? outlet : -inlet).center)
    for (let j = 0; j < n; j++) {
      const start = i ? j : j + 1,
        end = i ? j + 1 : j
      const cap = 2 * sideCount + (i ? 2 : 1)
      faceID.push(cap)
      if (a.inner) faceID.push(cap)
      if (a.inner) quad(index(i, start), index(i, end), index(i, end, true), index(i, start, true))
      else tri.push(center, index(i, start), index(i, end))
    }
  }
  return {
    capStart,
    numProp: 3,
    vertProperties: new Float32Array(v),
    triVerts: new Uint32Array(tri),
    faceID: new Uint32Array(faceID),
  }
}
