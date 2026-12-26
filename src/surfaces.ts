import type { XYZ } from './advancedSpec'
import type { BoundaryPatch } from './manufacturingSpec'
import { add, dot, mul, sub, unit } from './assemblyMath'
import { length3, meshData, mix3, normalOf, type OpenMesh } from './manufacturingMesh'

type Use = { face: number; a: number; b: number }
const key = (a: number, b: number) => (a < b ? a + '/' + b : b + '/' + a)
function edgeUses(triangles: number[]) {
  const uses = new Map<string, Use[]>()
  for (let i = 0; i < triangles.length; i += 3)
    for (let j = 0; j < 3; j++) {
      const a = triangles[i + j],
        b = triangles[i + ((j + 1) % 3)]
      const id = key(a, b),
        group = uses.get(id) ?? []
      group.push({ face: i / 3, a, b })
      uses.set(id, group)
    }
  return uses
}
const boundaryEdges = ({ triangles }: OpenMesh) =>
  [...edgeUses(triangles).values()].filter((es) => es.length === 1).map(([e]) => e)

export function surfaceMetrics(mesh: OpenMesh) {
  const area = mesh.triangles.reduce(
    (sum, index, i, list) =>
      i % 3 === 0
        ? sum + length3(normalOf(mesh.points[index], mesh.points[list[i + 1]], mesh.points[list[i + 2]])) / 2
        : sum,
    0,
  )
  const borders = boundaryEdges(mesh)
  const perimeter = borders.reduce((sum, e) => sum + length3(sub(mesh.points[e.a], mesh.points[e.b])), 0)
  return { area, perimeter, freeEdges: borders.length }
}

class VertexPool {
  points: XYZ[] = []
  private cells = new Map<string, number[]>()
  constructor(private tolerance: number) {}
  add(point: XYZ) {
    const [x, y, z] = point.map((v) => Math.floor(v / this.tolerance))
    for (let a = x - 1; a <= x + 1; a++)
      for (let b = y - 1; b <= y + 1; b++)
        for (let c = z - 1; c <= z + 1; c++) {
          const near = this.cells.get([a, b, c].join('/'))
          const found = near?.find((i) => length3(sub(this.points[i], point)) <= this.tolerance)
          if (found !== undefined) return found
        }
    const id = this.points.length,
      k = [x, y, z].join('/')
    const cell = this.cells.get(k) ?? []
    cell.push(id)
    this.cells.set(k, cell)
    this.points.push(point)
    return id
  }
}

export function boundarySurface({ corners, mids }: BoundaryPatch): OpenMesh {
  const [a, b, c, d] = corners
  const mid = (i: number, p: XYZ, q: XYZ) => mids?.[i] ?? mix3(p, q, 0.5)
  const curve = (p: XYZ, q: XYZ, m: XYZ, t: number) =>
    add(mix3(p, q, t), mul(sub(m, mix3(p, q, 0.5)), 4 * t * (1 - t)))
  const patch = (u: number, v: number) => {
    const bottom = curve(a, b, mid(0, a, b), u),
      top = curve(d, c, mid(2, d, c), u)
    const left = curve(a, d, mid(3, a, d), v),
      right = curve(b, c, mid(1, b, c), v)
    const corner = mix3(mix3(a, b, u), mix3(d, c, u), v)
    return sub(add(mix3(bottom, top, v), mix3(left, right, u)), corner)
  }
  const n = 16,
    points: XYZ[] = [],
    triangles: number[] = []
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) points.push(patch(i / n, j / n))
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const k = j * (n + 1) + i
      triangles.push(k, k + 1, k + n + 2, k, k + n + 2, k + n + 1)
    }
  const normals = triangles.flatMap((a, i) =>
    i % 3 === 0 ? [normalOf(points[a], points[triangles[i + 1]], points[triangles[i + 2]])] : [],
  )
  if (
    normals.some((n) => length3(n) < 1e-8) ||
    normals.some((n, i) => i % 2 === 0 && dot(n, normals[i + 1]) <= 0)
  )
    throw Error('曲面边界形成退化或折返区域，请调整角点和边界中点')
  return { points, triangles }
}

export function trimSurface(mesh: OpenMesh, normal: XYZ, offset: number, direction: number): OpenMesh {
  const vertices = new VertexPool(1e-7),
    triangles: number[] = []
  const distance = (p: XYZ) => (dot(normal, p) - offset) * (direction === 1 ? 1 : -1)
  let removed = false
  for (let i = 0; i < mesh.triangles.length; i += 3) {
    const face = mesh.triangles.slice(i, i + 3).map((v) => mesh.points[v])
    const loop: number[] = []
    for (let j = 0; j < 3; j++) {
      const a = face[j],
        b = face[(j + 1) % 3]
      const da = distance(a),
        db = distance(b)
      if (da >= 0) loop.push(vertices.add(a))
      else removed = true
      if (da * db < 0) loop.push(vertices.add(mix3(a, b, da / (da - db))))
    }
    for (let j = 1; j < loop.length - 1; j++) {
      const tri = [loop[0], loop[j], loop[j + 1]]
      if (new Set(tri).size === 3) triangles.push(...tri)
    }
  }
  if (!triangles.length || !removed) throw Error('修剪平面需要穿过曲面并保留一部分')
  return { points: vertices.points, triangles }
}

function orient(mesh: OpenMesh, requireConnected: boolean) {
  const { points, triangles } = mesh,
    uses = edgeUses(triangles)
  const count = triangles.length / 3,
    links: Array<{ face: number; reverse: boolean }[]> = Array.from({ length: count }, () => [])
  for (const group of uses.values()) {
    if (group.length > 2) throw Error('同一条边有超过两张面，无法缝合或加厚')
    if (group.length === 2) {
      const [a, b] = group,
        reverse = a.a === b.a
      links[a.face].push({ face: b.face, reverse })
      links[b.face].push({ face: a.face, reverse })
    }
  }
  const signs = new Int8Array(count)
  let components = 0
  for (let i = 0; i < count; i++)
    if (!signs[i]) {
      components++
      const stack = [i]
      signs[i] = 1
      while (stack.length) {
        const face = stack.pop()!
        for (const other of links[face]) {
          const sign = signs[face] * (other.reverse ? -1 : 1)
          if (signs[other.face] && signs[other.face] !== sign) throw Error('曲面无法获得一致的法向')
          if (!signs[other.face]) {
            signs[other.face] = sign
            stack.push(other.face)
          }
        }
      }
    }
  if (requireConnected && components !== 1) throw Error('曲面未形成连续缝合边，请检查边界和缝合公差')
  const oriented = triangles.slice()
  signs.forEach((s, i) => {
    if (s < 0) [oriented[3 * i + 1], oriented[3 * i + 2]] = [oriented[3 * i + 2], oriented[3 * i + 1]]
  })
  const closed = [...uses.values()].every((group) => group.length === 2)
  if (closed) {
    let volume = 0
    for (let i = 0; i < oriented.length; i += 3)
      volume += dot(points[oriented[i]], crossPoints(points[oriented[i + 1]], points[oriented[i + 2]]))
    if (volume < 0)
      for (let i = 0; i < oriented.length; i += 3)
        [oriented[i + 1], oriented[i + 2]] = [oriented[i + 2], oriented[i + 1]]
  }
  return { points, triangles: oriented }
}
function crossPoints(a: XYZ, b: XYZ) {
  return normalOf([0, 0, 0], a, b)
}

export function sewSurfaces(meshes: OpenMesh[], tolerance: number): OpenMesh {
  const pool = new VertexPool(tolerance)
  const inputs = meshes.map((mesh) => {
    const vertices = mesh.points.map((p) => pool.add(p))
    const edge = boundaryEdges(mesh).map(({ a, b }) => [vertices[a], vertices[b]] as [number, number])
    return { edge, faces: mesh.triangles.map((i) => vertices[i]) }
  })
  const starts = [...new Set(inputs.flatMap((m) => m.edge.flat()))]
  if (starts.length > 5000) throw Error('曲面自由边超过本机缝合上限')
  const triangles: number[] = []
  for (const input of inputs) {
    const inserts = new Map<string, number[]>()
    for (const [a, b] of input.edge) {
      const p = pool.points[a],
        q = pool.points[b],
        dir = sub(q, p),
        square = dot(dir, dir)
      if (a === b) throw Error('缝合公差大于最短边，请减小公差')
      const stops = starts
        .flatMap((id) => {
          if (id === a || id === b) return []
          const d = sub(pool.points[id], p),
            t = dot(d, dir) / square
          return t > 1e-6 && t < 1 - 1e-6 && length3(sub(d, mul(dir, t))) <= tolerance ? [{ id, t }] : []
        })
        .sort((l, r) => l.t - r.t)
      if (stops.length) {
        const ids = stops.map(({ id }) => id)
        inserts.set(a + '/' + b, ids)
        inserts.set(b + '/' + a, ids.slice().reverse())
      }
    }
    for (let i = 0; i < input.faces.length; i += 3) {
      const face = input.faces.slice(i, i + 3)
      if (new Set(face).size !== 3) throw Error('缝合公差会使面片塌陷，请减小公差')
      const outline = face.flatMap((a, j) => [a, ...(inserts.get(a + '/' + face[(j + 1) % 3]) ?? [])])
      if (outline.length === 3) triangles.push(...face)
      else {
        const center = pool.points.length
        pool.points.push(
          mul(
            face.reduce((s, i) => add(s, pool.points[i]), [0, 0, 0] as XYZ),
            1 / 3,
          ),
        )
        outline.forEach((a, j) => triangles.push(center, a, outline[(j + 1) % outline.length]))
      }
    }
  }
  return orient({ points: pool.points, triangles }, true)
}

export function thickenSurface(input: OpenMesh, thickness: number, side: number) {
  const mesh = orient(input, true),
    { points, triangles } = mesh
  const incident: XYZ[][] = points.map(() => [])
  for (let i = 0; i < triangles.length; i += 3) {
    const indices = triangles.slice(i, i + 3)
    const n = normalOf(points[indices[0]], points[indices[1]], points[indices[2]])
    if (length3(n) < 1e-10) throw Error('曲面包含退化面片')
    const direction = unit(n)
    for (const id of indices) {
      // Weight geometric face directions independently of triangulation.
      if (!incident[id].some((prior) => dot(prior, direction) > 1 - 1e-9)) incident[id].push(direction)
    }
  }
  const offsets = incident.map((faces) => {
    const average = unit(faces.reduce(add, [0, 0, 0] as XYZ))
    const limit = Math.min(...faces.map((v) => dot(average, v)))
    if (!Number.isFinite(limit) || limit < 0.24) throw Error('曲面折角过尖，无法按指定厚度偏置')
    return mul(average, 1 / limit)
  })
  const distances =
    side === 1 ? [0, thickness] : side === 2 ? [-thickness, 0] : [-thickness / 2, thickness / 2]
  const n = points.length,
    outer = distances.flatMap((d) => points.map((p, i) => add(p, mul(offsets[i], d))))
  const output: number[] = []
  for (let i = 0; i < triangles.length; i += 3) {
    const [a, b, c] = triangles.slice(i, i + 3)
    const compare = normalOf(points[a], points[b], points[c])
    if ([0, n].some((k) => dot(compare, normalOf(outer[a + k], outer[b + k], outer[c + k])) <= 1e-13))
      throw Error('加厚的偏置面发生折返，请减小厚度')
    output.push(c, b, a, a + n, b + n, c + n)
  }
  for (const { a, b } of boundaryEdges(mesh)) output.push(a, b, b + n, a, b + n, a + n)
  return meshData(outer, output)
}
