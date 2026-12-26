// Display topology is derived from connected triangles, never saved by triangle index.
import type { Shape } from './model'
import { edgeKey } from './finishing'
import type { FaceRef, EdgeRef } from './project'
import type { Vec3 } from 'manifold-3d'
import type { Frame } from './frame'
import { add, dot, mul, sub } from './assemblyMath'
import {
  angleKey, arcKey, arcStation, coversAngle, matchesRotary, radial, rotaryAngle, rotaryKey, rotaryRef,
  tau, turnAngle, type ArcRef, type RotaryArc, type RotarySurface,
} from './rotary'

export type Face = {
  kind: 'face'
  owner: number
  triangles: number[]
  edges: Edge[]
  area: number
  plane?: number
  sign: number
  offset: number
  support?: FaceRef
  basis?: Frame
  issue?: string
  rotary?: RotarySurface
}
export type HoleRim = { ref: EdgeRef; center: Vec3; radius: number }
export type Edge = {
  ref?: EdgeRef
  holeRim?: HoleRim
  arc?: RotaryArc
  capKey?: string
  normals?: [Vec3, Vec3]
  ends?: [Vec3, Vec3]
  kind: 'edge'
  segments: number[][]
  length: number
  corners: Vertex[]
}
export type Vertex = { kind: 'vertex'; index: number }
export type Pick = Face | Edge | Vertex
export const planeAxis = [2, 1, 0]
export const faceName = (plane: number, sign: number) =>
  (sign > 0 ? ['前', '上', '右'] : ['后', '下', '左'])[plane] + '表面'
function surfaceGroupKey(ref: FaceRef, plane: number) {
  return ref.surface ? [ref.owner, ref.surface].join('/') : [ref.owner, plane, ref.sign].join('/')
}
export function surfaceKey(ref: FaceRef, plane: number) {
  return surfaceGroupKey(ref, plane) + (ref.anchor ? '@' + ref.anchor.join(',') : '')
}

// Anchors use integer thousandths of a millimeter in view coordinates. The
// dropped axis lets one point follow a planar face when it moves normally.
const resolution = 1000
function containsAnchor(face: Face, anchor: number[], pos: Float32Array, index: Uint32Array) {
  const [axis, x, y] = anchor
  const u = (axis + 1) % 3,
    v = (axis + 2) % 3
  return face.triangles.some((tri) => {
    const a = index[tri * 3] * 3,
      b = index[tri * 3 + 1] * 3,
      c = index[tri * 3 + 2] * 3
    const ax = pos[b + u] - pos[a + u],
      ay = pos[b + v] - pos[a + v]
    const bx = pos[c + u] - pos[a + u],
      by = pos[c + v] - pos[a + v]
    const dx = x / resolution - pos[a + u],
      dy = y / resolution - pos[a + v]
    const det = ax * by - ay * bx
    if (Math.abs(det) < 1e-10) return false
    const r = (dx * by - dy * bx) / det,
      s = (ax * dy - ay * dx) / det
    return r >= -1e-6 && s >= -1e-6 && r + s <= 1 + 1e-6
  })
}

class EdgeIndex extends Map<string, Edge> {
  constructor(
    entries: Map<string, Edge>,
    private groups: Map<string, Edge[]>,
    private arcs: Map<string, Edge[]>,
  ) {
    super(entries)
  }
  override get(key: string) {
    if (key.startsWith('arc:')) {
      const [group, witness] = key.split('@')
      const edges = this.arcs.get(group) ?? []
      const candidates = witness === undefined ? edges : edges.filter((e) => {
        const [angle, station] = witness.split(',')
        return (angle === '-' || coversAngle(e.arc!, +angle)) &&
          (station === undefined || Math.abs(arcStation(e.arc!) - +station) <= 2)
      })
      return candidates.length === 1 ? candidates[0] : undefined
    }
    if (!key.startsWith('segment:')) return super.get(key)
    const [group, witness] = key.split('@')
    const edges = this.groups.get(group)
    if (!edges) return super.get(key)
    const candidates = witness
      ? edges.filter((edge) => {
          const [axis, coordinate] = witness.split(',').map(Number)
          const [a, b] = edge.ends!.map((p) => p[axis] * resolution)
          return coordinate >= Math.min(a, b) - 1e-4 && coordinate <= Math.max(a, b) + 1e-4
        })
      : edges
    return candidates.length === 1 ? candidates[0] : undefined
  }
  override has(key: string) {
    return !!this.get(key)
  }
}
function faceFrame(nx: number, ny: number, nz: number, axis: 0 | 1): Frame {
  const n: Vec3 = [nx, -nz, ny]
  const x: Vec3 = axis === 0 ? [1, 0, 0] : [0, 1, 0]
  const dot = n[0] * x[0] + n[1] * x[1]
  const tangent = x.map((v, i) => v - dot * n[i]) as Vec3
  if (Math.hypot(...tangent) < 1e-4) throw Error('斜面方向已改变，请重选支撑面')
  const u = tangent.map((v) => v / Math.hypot(...tangent)) as Vec3
  const v: Vec3 = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]]
  return { u, v, n }
}
export function faceBasis(basis: Frame | undefined, current?: FaceRef, saved?: FaceRef) {
  if (!basis || saved?.frameAxis === undefined || saved.frameAxis === current?.frameAxis) return basis
  const [nx, nz, ny] = basis.n
  return faceFrame(nx, ny, -nz, saved.frameAxis)
}
type MeshData = {
  pos: Shape['pos']
  index: Shape['index']
  ids: Shape['ids']
  bounds?: Shape['bounds']
  patches?: Shape['patches']
  holeRims?: HoleRim[]
  rotary?: RotarySurface[]
}
export function topology({ pos, index, ids, bounds, patches, holeRims, rotary }: MeshData) {
  const count = ids.length,
    n = pos.length / 3
  const parent = Int32Array.from(ids, (_, i) => i)
  function root(i: number) {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]]
      i = parent[i]
    }
    return i
  }
  const normals = new Float64Array(count * 3),
    area = new Float64Array(count)
  const facing = new Int8Array(count)
  const half = new Map<number, number>()
  const pairs: number[][] = []
  for (let i = 0; i < count; i++) {
    const t = i * 3,
      a = index[t] * 3,
      b = index[t + 1] * 3,
      c = index[t + 2] * 3
    const x = pos[b] - pos[a],
      y = pos[b + 1] - pos[a + 1],
      z = pos[b + 2] - pos[a + 2]
    const u = pos[c] - pos[a],
      v = pos[c + 1] - pos[a + 1],
      w = pos[c + 2] - pos[a + 2]
    const nx = y * w - z * v,
      ny = z * u - x * w,
      nz = x * v - y * u,
      len = Math.hypot(nx, ny, nz)
    area[i] = len / 2
    if (len > 0) {
      normals[t] = nx / len
      normals[t + 1] = ny / len
      normals[t + 2] = nz / len
      for (let k = 0; k < 3; k++)
        if (pos[a + k] === pos[b + k] && pos[a + k] === pos[c + k])
          facing[i] = (k + 1) * Math.sign(normals[t + k])
    }
    for (let k = 0; k < 3; k++) {
      const p = index[t + k],
        q = index[t + ((k + 1) % 3)],
        key = Math.min(p, q) * n + Math.max(p, q)
      const j = half.get(key)
      if (j === undefined) {
        half.set(key, i)
        continue
      }
      half.delete(key)
      const s = j * 3
      const dot = normals[t] * normals[s] + normals[t + 1] * normals[s + 1] + normals[t + 2] * normals[s + 2]
      const sameSurface = patches?.[i] ? patches[i] === patches[j] : facing[i] === facing[j] && dot > 0.975
      if (ids[i] === ids[j] && sameSurface) parent[root(j)] = root(i)
      else pairs.push([p, q, i, j])
    }
  }
  // An axis-aligned triangle on a curved patch does not make it a plane.
  if (patches)
    for (let i = 0; i < count; i++) {
      if (patches[i] && facing[root(i)] !== facing[i]) facing[root(i)] = 0
    }
  const regions = new Map<number, Face>()
  const triangleFaces: Face[] = []
  const candidates = new Map<string, Face[]>()
  for (let i = 0; i < count; i++) {
    const key = root(i)
    let face = regions.get(key)
    if (!face) {
      const axis = Math.abs(facing[key]) - 1,
        plane = axis >= 0 ? planeAxis.indexOf(axis) : undefined
      const sign = Math.sign(facing[key]),
        offset = axis >= 0 ? pos[index[i * 3] * 3 + axis] : 0
      const owner = ids[i]
      face = { kind: 'face', owner, triangles: [], edges: [], area: 0, plane, sign, offset }
      regions.set(key, face)
      const bound = bounds?.[owner]?.[sign > 0 ? 1 : 0][axis]
      if (plane !== undefined && bound !== undefined && Math.fround(bound) === offset) {
        const id = surfaceKey({ owner, sign }, plane)
        if (!candidates.has(id)) candidates.set(id, [])
        candidates.get(id)!.push(face)
      } else face.issue = plane === undefined ? '请选择与基准面平行的平面' : '请选择拉伸实体的外侧平面'
    }
    face.triangles.push(i)
    face.area += area[i]
    triangleFaces.push(face)
  }
  const surfaces = new Map<string, Face>()
  const slopes = new Map<string, Face[]>()
  const rotaryGroups = new Map<string, Face[]>()
  const rotaryByOwner = new Map<number, RotarySurface[]>()
  const point = (i: number): Vec3 => [pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]]
  const triPoints = (i: number) => [point(index[3 * i]), point(index[3 * i + 1]), point(index[3 * i + 2])]
  const normal = (i: number): Vec3 => [normals[3 * i], normals[3 * i + 1], normals[3 * i + 2]]
  const triangleCenter = (i: number) => mul(triPoints(i).reduce(add), 1 / 3)
  const largest = (face: Face) => face.triangles.reduce((max, i) => (area[i] > area[max] ? i : max))
  for (const s of rotary ?? []) {
    const list = rotaryByOwner.get(s.owner) ?? []
    list.push(s)
    rotaryByOwner.set(s.owner, list)
  }
  for (const face of regions.values()) {
    if (face.plane !== undefined || face.owner < 1) continue
    const sample = largest(face)
    const [nx, ny, nz] = normals.slice(sample * 3, sample * 3 + 3)
    const i = index[sample * 3] * 3
    const offset = nx * pos[i] + ny * pos[i + 1] + nz * pos[i + 2]
    const onPlane = (i: number) => {
      const x = pos[i * 3],
        y = pos[i * 3 + 1],
        z = pos[i * 3 + 2]
      return Math.abs(nx * x + ny * y + nz * z - offset) <= Math.max(1e-5, Math.hypot(x, y, z) * 5e-7)
    }
    const flat =
      face.triangles.every(
        (i) => onPlane(index[i * 3]) && onPlane(index[i * 3 + 1]) && onPlane(index[i * 3 + 2]),
      )
    if (!flat) {
      const sources = rotaryByOwner.get(face.owner)?.filter((s) =>
        face.triangles.every((i) => {
          if (!triPoints(i).every((p) => matchesRotary(s, p))) return false
          const r = radial(s, rotaryAngle(s, triangleCenter(i)))
          const n = normal(i)
          const outward = dot(n, r) * Math.hypot(1, s.slope)
          return Math.abs(outward) > 0.99 && Math.abs(dot(n, s.axis) + s.slope * dot(n, r)) < 0.007
        }),
      )
      if (sources?.length === 1) {
        face.rotary = sources[0]
        face.issue = '曲面可用于轴引用，草图请选择平面'
        const key = rotaryKey(face.rotary)
        const group = rotaryGroups.get(key) ?? []
        group.push(face)
        rotaryGroups.set(key, group)
      }
      continue
    }
    const patch = patches?.[sample]
    const surface = patch ? 'p' + patch : 'n' + [nx, ny, nz].map((v) => Math.round(v * 10000)).join(',')
    const ref: FaceRef = { owner: face.owner, sign: 1, surface, frameAxis: Math.abs(nx) < 0.9 ? 0 : 1 }
    const key = surfaceKey(ref, 1)
    const group = slopes.get(key) ?? []
    face.offset = offset
    face.sign = 1
    face.basis = faceFrame(nx, ny, nz, ref.frameAxis!)
    face.support = ref
    group.push(face)
    slopes.set(key, group)
  }
  const surfaceGroups = new Map([...candidates, ...slopes])
  const coplanar = (group: Face[]) => group.every((face) => Math.abs(face.offset - group[0].offset) <= 0.0001)
  for (const [key, group] of surfaceGroups) {
    if (!coplanar(group)) {
      for (const face of group) {
        face.support = undefined
        face.issue = '同向表面位于不同平面，无法唯一定位'
      }
      continue
    }
    for (const face of group) {
      const ref = face.support ?? { owner: face.owner, sign: face.sign }
      if (group.length === 1) {
        face.support = ref
        face.issue = undefined
        surfaces.set(key, face)
        continue
      }
      const tri = face.triangles.reduce((best, i) => (area[i] > area[best] ? i : best))
      const normal = normals.subarray(tri * 3, tri * 3 + 3)
      const axis = [0, 1, 2].reduce((best, i) => (Math.abs(normal[i]) > Math.abs(normal[best]) ? i : best))
      const points = index.subarray(tri * 3, tri * 3 + 3)
      const center = (k: number) =>
        Math.round(
          ((pos[points[0] * 3 + k] + pos[points[1] * 3 + k] + pos[points[2] * 3 + k]) * resolution) / 3,
        )
      const anchor: [number, number, number] = [axis, center((axis + 1) % 3), center((axis + 2) % 3)]
      const matches = group.filter((f) => containsAnchor(f, anchor, pos, index))
      face.support = matches.length === 1 && matches[0] === face ? { ...ref, anchor } : undefined
      face.issue = face.support ? undefined : '此面片段无法唯一定位'
      if (face.support) surfaces.set(surfaceKey(face.support, face.plane ?? 1), face)
    }
  }
  function resolveSurface(key: string) {
    const [base, witness] = key.split('@')
    if (!witness) return surfaces.get(key)
    const anchor = witness.split(',').map(Number)
    const group = surfaceGroups.get(base)
    if (!group || !coplanar(group)) return
    const matches = group.filter((face) => containsAnchor(face, anchor, pos, index))
    return matches.length === 1 ? matches[0] : undefined
  }
  // A witness is an angle and fractional station on the original rotary tool.
  // Unwrap around the witness to test facets on either side of the seam.
  function rotaryContains(face: Face, angle: number, station: number) {
    const s = face.rotary!
    return face.triangles.some((i) => {
      const [[a, u], [b, v], [c, w]] = triPoints(i).map((p) => [
        turnAngle(rotaryAngle(s, p) - angle + Math.PI) - Math.PI,
        dot(sub(p, s.start), s.axis) / s.length - station,
      ])
      if (Math.max(a, b, c) - Math.min(a, b, c) > Math.PI) return false
      const x = (b - a) * (-u) - (v - u) * (-a)
      const y = (c - b) * (-v) - (w - v) * (-b)
      const z = (a - c) * (-w) - (u - w) * (-c)
      return [x, y, z].every((q) => q >= -1e-8) || [x, y, z].every((q) => q <= 1e-8)
    })
  }
  function resolveRotary(key: string) {
    const [group, witness] = key.split('@')
    const faces = rotaryGroups.get(group) ?? []
    const candidates = witness === undefined ? faces : faces.filter((face) => {
      const [angle, station] = witness.split(',').map((s) => +s / 1e6)
      return rotaryContains(face, angle, station)
    })
    return candidates.length === 1 ? candidates[0] : undefined
  }
  const rotaryFaces = new Map<string, Face>()
  for (const [key, faces] of rotaryGroups)
    for (const face of faces) {
      const s = face.rotary!
      const p = triangleCenter(largest(face))
      const h = Math.round(dot(sub(p, s.start), s.axis) * 1e6 / s.length)
      const id = faces.length === 1 ? key : key + '@' + angleKey(rotaryAngle(s, p)) + ',' + h
      if (resolveRotary(id) === face) rotaryFaces.set(id, face)
    }
  // Join boundary fragments only while the same two faces meet. A smooth circular
  // rim has no selectable corners, even when the display mesh is very fine.
  const byPair = new Map<number, number[][]>()
  const incident = new Map<number, Set<number>>()
  for (const [p, q, i, j] of pairs) {
    const a = root(i),
      b = root(j)
    if (a === b) continue
    const key = Math.min(a, b) * count + Math.max(a, b)
    if (!byPair.has(key)) byPair.set(key, [])
    byPair.get(key)!.push([p, q])
    for (const v of [p, q]) {
      if (!incident.has(v)) incident.set(v, new Set())
      incident.get(v)!.add(key)
    }
  }
  const selectable = new Map<string, Edge>()
  const duplicate = new Set<string>()
  const edgeGroups = new Map<string, Edge[]>()
  const rims = new Map<number, HoleRim[]>()
  for (const rim of holeRims ?? []) {
    const list = rims.get(rim.ref.owner) ?? []
    list.push(rim)
    rims.set(rim.ref.owner, list)
  }
  const holeEdges = new Map<string, Edge[]>()
  const arcGroups = new Map<string, Edge[]>()
  const arcRefs = new Map<Edge, ArcRef>()
  function identifyArc(edge: Edge, wall: Face, cap: Face) {
    const s = wall.rotary
    if (!s || cap.owner <= 0 || edge.segments.length < 3 || ![0, 2].includes(edge.corners.length)) return
    const capNormal = normal(largest(cap))
    const alignment = dot(capNormal, s.axis)
    if (Math.abs(alignment) < 1 - 1e-7 ||
      cap.triangles.some((i) => dot(capNormal, normal(i)) < 1 - 1e-7)) return
    const vertex = point(edge.segments[0][0])
    const h = dot(sub(vertex, s.start), s.axis)
    const center = add(s.start, mul(s.axis, h))
    const radius = s.radius + s.slope * h
    if (radius < 0.001 || !edge.segments.every((segment) =>
      segment.every((i) => Math.abs(dot(sub(point(i), center), s.axis)) < 1e-4))) return
    const open = edge.corners.length === 2
    const side = alignment > 0 ? 1 : -1
    const [first, second] = edge.segments[0]
    const adjacent = wall.triangles.find((i) => {
      const vertices = index.subarray(i * 3, i * 3 + 3)
      return vertices.includes(first) && vertices.includes(second)
    })
    if (adjacent === undefined) return
    const next = index.subarray(adjacent * 3, adjacent * 3 + 3).find((i) => i !== first && i !== second)!
    // The wall must recede behind the cap. A concave blend at a boss root
    // requires a material-adding tool and can overlap the outer rim in projection.
    if (side * dot(sub(point(next), center), s.axis) >= -1e-6) return
    const kind = { surface: rotaryRef(s), cap: cap.owner, side, open } as const
    const step = (a: number, b: number) =>
      turnAngle(rotaryAngle(s, point(b)) - rotaryAngle(s, point(a)) + Math.PI) - Math.PI
    const sweep = edge.segments.reduce((sum, [a, b]) => sum + Math.abs(step(a, b)), 0)
    if (sweep < 0.03 || sweep > tau + 1e-5 || (!open && Math.abs(sweep - tau) > 1e-5)) return
    let start = 0
    if (open) {
      const first = edge.corners[0].index
      const neighbor = edge.segments.find((seg) => seg.includes(first))!.find((i) => i !== first)!
      start = rotaryAngle(s, point(step(first, neighbor) > 0 ? first : edge.corners[1].index))
    }
    const sample = largest(wall)
    const inward = dot(normal(sample), radial(s, rotaryAngle(s, triangleCenter(sample)))) < 0
    edge.arc = { surface: s, center, normal: s.axis, radius, sweep: open ? sweep : tau, start, inward, side }
    if (cap.support) edge.capKey = surfaceKey(cap.support, cap.plane ?? 1)
    const key = arcKey(kind)
    const group = arcGroups.get(key) ?? []
    group.push(edge)
    arcGroups.set(key, group)
    arcRefs.set(edge, kind)
  }
  function identifyHole(edge: Edge, left: Face, right: Face) {
    if (edge.corners.length || edge.segments.length < 32) return
    const owners = left.owner === right.owner ? [left.owner] : [left.owner, right.owner]
    const candidates = owners
      .flatMap((owner) => rims.get(owner) ?? [])
      .filter((rim) => {
        const { ref, center, radius } = rim
        const axis = Math.abs(ref.a) - 1
        const u = (axis + 1) % 3,
          v = (axis + 2) % 3
        const tolerance = Math.max(1e-5, Math.max(...center.map(Math.abs), radius) * 2e-7)
        if (Math.abs(edge.length / (2 * Math.PI * radius) - 1) > 0.001) return false
        return edge.segments.every((segment) =>
          segment.every(
            (i) =>
              Math.abs(pos[i * 3 + axis] - center[axis]) <= tolerance &&
              Math.abs(Math.hypot(pos[i * 3 + u] - center[u], pos[i * 3 + v] - center[v]) - radius) <=
                tolerance,
          ),
        )
      })
    for (const rim of candidates) {
      const key = edgeKey(rim.ref)
      const list = holeEdges.get(key) ?? []
      list.push(edge)
      holeEdges.set(key, list)
    }
    if (candidates.length === 1) edge.holeRim = candidates[0]
  }
  function identify(edge: Edge, left: Face, right: Face) {
    if (!left.support || left.basis || right.basis || left.owner !== right.owner) return
    const owner = left.owner,
      [lo, hi] = bounds![owner]
    // A cavity floor is a sketch/drill support only. Its boundary is concave.
    if (lo.some((x, i) => x === hi[i])) return
    const side = (f: Face) => f.sign * (planeAxis[f.plane!] + 1)
    const a = side(left),
      k = Math.abs(a) - 1
    if (right.support) {
      const b = side(right),
        axis = 3 - k - (Math.abs(b) - 1)
      if (Math.abs(a) === Math.abs(b) || Math.abs(edge.length - (hi[axis] - lo[axis])) > 1e-4) return
      return Math.abs(a) < Math.abs(b) ? { owner, a, b } : { owner, a: b, b: a }
    }
    if (right.plane !== undefined || edge.corners.length || edge.segments.length < 32) return
    const u = (k + 1) % 3,
      v = (k + 2) % 3,
      r = (hi[u] - lo[u]) / 2
    const mid = (i: number) => (lo[i] + hi[i]) / 2
    if (Math.abs(hi[v] - lo[v] - 2 * r) > 1e-4 || Math.abs(edge.length / (2 * Math.PI * r) - 1) > 0.001)
      return
    if (
      edge.segments.every(
        ([i]) => Math.abs(Math.hypot(pos[i * 3 + u] - mid(u), pos[i * 3 + v] - mid(v)) - r) < 1e-4,
      )
    )
      return { owner, a, b: 0 }
  }
  const vertices = new Map<number, Vertex>(),
    edges: Edge[] = []
  for (const [key, segments] of byPair) {
    const links = new Map<number, number[]>()
    segments.forEach((seg, i) => {
      for (const p of seg) {
        if (!links.has(p)) links.set(p, [])
        links.get(p)!.push(i)
      }
    })
    const done = new Set<number>()
    for (let i = 0; i < segments.length; i++) {
      if (done.has(i)) continue
      const edge: Edge = { kind: 'edge', segments: [], length: 0, corners: [] },
        stack = [i]
      while (stack.length) {
        const j = stack.pop()!
        if (done.has(j)) continue
        done.add(j)
        edge.segments.push(segments[j])
        const [p, q] = segments[j].map((v) => 3 * v)
        edge.length += Math.hypot(pos[p] - pos[q], pos[p + 1] - pos[q + 1], pos[p + 2] - pos[q + 2])
        for (const v of segments[j]) {
          if (links.get(v)!.length === 2 && incident.get(v)!.size === 1) stack.push(...links.get(v)!)
          else {
            if (!vertices.has(v)) vertices.set(v, { kind: 'vertex', index: v })
            edge.corners.push(vertices.get(v)!)
          }
        }
      }
      edges.push(edge)
      const left = regions.get(Math.floor(key / count))!,
        right = regions.get(key % count)!
      left.edges.push(edge)
      right.edges.push(edge)
      identifyArc(edge, left, right)
      identifyArc(edge, right, left)
      const pair = [left, right] as const
      const faceKeys = pair.flatMap((f) => (f.support ? [surfaceGroupKey(f.support, f.plane ?? 1)] : []))
      if (faceKeys.length === 2) edge.normals = pair.map((f) => toKernelNormal(f)) as [Vec3, Vec3]
      const ref = identify(edge, left, right) ?? identify(edge, right, left)
      if (faceKeys.length === 2 && faceKeys[0] !== faceKeys[1] && edge.corners.length === 2) {
        const points = edge.corners.map(
          ({ index }) => Array.from(pos.subarray(index * 3, index * 3 + 3)) as Vec3,
        )
        const [a, b] = points
        const length = Math.hypot(...a.map((value, i) => value - b[i]))
        if (length > 1e-5 && Math.abs(length - edge.length) <= Math.max(1e-5, length * 1e-6)) {
          const segment = faceKeys.sort() as [string, string]
          const base: EdgeRef = { owner: Number(segment[0].split('/')[0]), a: 1, b: 2, segment }
          edge.ref = ref ?? base
          edge.ends = points.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]) as [Vec3, Vec3]
          const id = edgeKey(base)
          const group = edgeGroups.get(id) ?? []
          group.push(edge)
          edgeGroups.set(id, group)
          if (!ref) continue
        }
      }
      if (ref) {
        const id = edgeKey(ref)
        if (selectable.has(id)) duplicate.add(id)
        selectable.set(id, edge)
        edge.ref = ref
      } else identifyHole(edge, left, right)
    }
  }
  for (const id of duplicate) selectable.delete(id)
  if (duplicate.size) for (const e of edges) if (e.ref && duplicate.has(edgeKey(e.ref))) delete e.ref
  for (const group of edgeGroups.values()) {
    for (const edge of group) {
      if (!edge.ref?.segment) continue
      const [a, b] = edge.ends!
      const width = a.map((v, i) => Math.abs(v - b[i]))
      const axis = width.indexOf(Math.max(...width))
      const coordinate = Math.round(((a[axis] + b[axis]) * resolution) / 2)
      const matches = group.filter((e) => {
        const [v, w] = e.ends!.map((p) => p[axis] * resolution)
        return coordinate >= Math.min(v, w) && coordinate <= Math.max(v, w)
      })
      if (matches.length === 1 && matches[0] === edge) {
        edge.ref = { ...edge.ref!, anchor: [axis, coordinate] }
        selectable.set(edgeKey(edge.ref), edge)
      } else delete edge.ref
    }
  }
  const projectable = new Map(selectable)
  for (const [key, matches] of holeEdges)
    if (matches.length === 1 && matches[0].holeRim) {
      const edge = matches[0]
      edge.ref = edge.holeRim!.ref
      projectable.set(key, edge)
    }
  const indexedArcs = new EdgeIndex(projectable, edgeGroups, arcGroups)
  for (const [edge, kind] of arcRefs) {
    if (edge.ref) continue
    const arc = edge.arc!
    const ref: EdgeRef = { owner: kind.surface.owner, a: 1, b: 0, arc: {
      ...kind, angle: kind.open ? angleKey(arc.start + arc.sweep / 2) : undefined,
    } }
    if (indexedArcs.get(edgeKey(ref)) !== edge)
      ref.arc!.station = Math.min(1e6, Math.max(0, arcStation(arc)))
    const key = edgeKey(ref)
    if (indexedArcs.get(key) === edge) {
      edge.ref = ref
      projectable.set(key, edge)
      selectable.set(key, edge)
    }
  }
  return {
    selectable: new EdgeIndex(selectable, edgeGroups, arcGroups),
    projectable: new EdgeIndex(projectable, edgeGroups, arcGroups),
    triangleFaces,
    faces: [...regions.values()],
    surfaces,
    resolveSurface,
    rotaryFaces,
    resolveRotary,
    edges,
    vertices,
  }
}
function toKernelNormal(f: Face): Vec3 {
  if (f.basis) return f.basis.n
  return f.plane === 0 ? [0, -f.sign, 0] : f.plane === 1 ? [0, 0, f.sign] : [f.sign, 0, 0]
}
