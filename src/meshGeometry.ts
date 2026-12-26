import type { XYZ } from './advancedSpec'
import type { Shape } from './model'
import { add, cross, dot, fromView, mul, sub, unit } from './assemblyMath'
import { meshLimits, validateMeshData, type EditableMesh, type MeshModifier } from './meshSpec'

const edgeKey = (a: number, b: number) => Math.min(a, b) + ':' + Math.max(a, b)
const areaNormal = (points: XYZ[], a: number, b: number, c: number) =>
  cross(sub(points[b], points[a]), sub(points[c], points[a]))
type Use = { a: number; b: number; opposite: number; face: number }
function edges(mesh: EditableMesh) {
  const table = new Map<string, Use[]>()
  for (let i = 0; i < mesh.triangles.length; i += 3) {
    for (let j = 0; j < 3; j++) {
      const a = mesh.triangles[i + j]
      const b = mesh.triangles[i + ((j + 1) % 3)]
      const key = edgeKey(a, b)
      const bucket = table.get(key) ?? []
      bucket.push({ a, b, opposite: mesh.triangles[i + ((j + 2) % 3)], face: i / 3 })
      table.set(key, bucket)
    }
  }
  return table
}
function compact(mesh: EditableMesh): EditableMesh {
  const vertices: XYZ[] = []
  const map = new Map<number, number>()
  const triangles = mesh.triangles.map((index) => {
    const known = map.get(index)
    if (known !== undefined) return known
    const next = vertices.length
    map.set(index, next)
    vertices.push(mesh.vertices[index])
    return next
  })
  return { vertices, triangles }
}
export function copyMesh(shape: Shape): EditableMesh {
  const vertices: XYZ[] = []
  const triangles: number[] = []
  const append = (pos: Float32Array, index: Uint32Array, start = 0, count = index.length / 3) => {
    const tooLarge = () =>
      new Error('可编辑副本最多支持 ' + meshLimits.faces.toLocaleString('zh-CN') + ' 个三角面和顶点')
    if (triangles.length / 3 + count > meshLimits.faces) throw tooLarge()
    const map = new Map<number, number>()
    for (const i of index.subarray(start * 3, (start + count) * 3)) {
      if (!map.has(i)) {
        if (vertices.length === meshLimits.vertices) throw tooLarge()
        map.set(i, vertices.length)
        vertices.push(fromView([pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]]))
      }
      triangles.push(map.get(i)!)
    }
  }
  if (shape.bodies?.length) {
    for (const body of shape.bodies) {
      if (!body.hidden) append(shape.pos, shape.index, body.triangleStart, body.triangleCount)
    }
  } else append(shape.pos, shape.index)
  for (const surface of shape.surfaces ?? []) append(surface.pos, surface.index)
  if (!triangles.length) throw Error('请先创建并显示实体或曲面')
  const mesh = { vertices, triangles }
  validateMeshData(mesh)
  return mesh
}
export function meshBounds(mesh: EditableMesh) {
  const lo: XYZ = [Infinity, Infinity, Infinity]
  const hi: XYZ = [-Infinity, -Infinity, -Infinity]
  for (const p of mesh.vertices) {
    for (let i = 0; i < 3; i++) {
      lo[i] = Math.min(lo[i], p[i])
      hi[i] = Math.max(hi[i], p[i])
    }
  }
  return { lo, hi }
}
export function moveMeshVertex(mesh: EditableMesh, id: number, value: XYZ): EditableMesh {
  if (!mesh.vertices[id] || value.some((n) => !Number.isFinite(n) || Math.abs(n) > 1e6))
    throw Error('顶点坐标超出范围')
  const vertices = mesh.vertices.slice()
  vertices[id] = value
  for (let f = 0; f < mesh.triangles.length; f += 3) {
    const a = mesh.triangles[f],
      b = mesh.triangles[f + 1],
      c = mesh.triangles[f + 2]
    if ((a === id || b === id || c === id) && Math.hypot(...areaNormal(vertices, a, b, c)) < 1e-10)
      throw Error('此位置会压扁相邻三角面')
  }
  return { vertices, triangles: mesh.triangles }
}
export type MeshRegion = { faces: number[]; normal: XYZ; border: Use[] }
export function meshRegion(mesh: EditableMesh, face: number): MeshRegion {
  const { triangles, vertices } = mesh
  const [a, b, c] = triangles.slice(face * 3, face * 3 + 3)
  if (c === undefined) throw Error('请选择一个网格面')
  const raw = areaNormal(vertices, a, b, c)
  if (Math.hypot(...raw) < 1e-10) throw Error('请选择有面积的网格面')
  const normal = unit(raw)
  const center = vertices[a]
  const edgeTable = edges(mesh)
  const included = new Set([face])
  const pending = [face]
  function planar(candidate: number) {
    const [p, q, r] = triangles.slice(candidate * 3, candidate * 3 + 3)
    const n = areaNormal(vertices, p, q, r)
    return (
      dot(normal, n) > Math.hypot(...n) * 0.999999 &&
      [p, q, r].every((v) => Math.abs(dot(sub(vertices[v], center), normal)) < 0.0001)
    )
  }
  for (let offset = 0; offset < pending.length; offset++) {
    const i = pending[offset] * 3
    for (let j = 0; j < 3; j++) {
      const uses = edgeTable.get(edgeKey(triangles[i + j], triangles[i + ((j + 1) % 3)]))!
      if (uses.length !== 2) continue
      const next = uses[0].face === pending[offset] ? uses[1].face : uses[0].face
      if (!included.has(next) && planar(next)) {
        included.add(next)
        pending.push(next)
      }
    }
  }
  const border: Use[] = []
  for (const uses of edgeTable.values()) {
    const active = uses.filter((u) => included.has(u.face))
    if (active.length === 1) border.push(active[0])
  }
  return { faces: pending, normal, border }
}
export function extrudeMeshRegion(mesh: EditableMesh, region: MeshRegion, distance: number): EditableMesh {
  if (!Number.isFinite(distance) || Math.abs(distance) < 0.001 || Math.abs(distance) > 10000)
    throw Error('挤出距离绝对值须在 0.001 到 10000 mm 内')
  if (!region.border.length) throw Error('当前选区没有可延伸的边界')
  if (mesh.triangles.length / 3 + 2 * region.border.length > meshLimits.faces)
    throw Error('挤出将超出网格副本的三角面上限')
  const vertices = mesh.vertices.slice()
  const triangles = mesh.triangles.slice()
  const added = new Map<number, number>()
  const offset = mul(region.normal, distance)
  function lifted(id: number) {
    const previous = added.get(id)
    if (previous !== undefined) return previous
    const next = vertices.length
    vertices.push(add(vertices[id], offset))
    added.set(id, next)
    return next
  }
  for (const face of region.faces) {
    for (let i = face * 3; i < face * 3 + 3; i++) triangles[i] = lifted(triangles[i])
  }
  for (const { a, b } of region.border) triangles.push(a, b, lifted(b), a, lifted(b), lifted(a))
  const result = compact({ vertices, triangles })
  validateMeshData(result)
  return result
}

function requireFaceBudget(count: number) {
  if (count > meshLimits.previewFaces)
    throw Error('修改器结果超过 ' + meshLimits.previewFaces.toLocaleString('zh-CN') + ' 个三角面')
}
function subdivide(mesh: EditableMesh): EditableMesh {
  requireFaceBudget((mesh.triangles.length / 3) * 4)
  const table = edges(mesh)
  const neighbors = mesh.vertices.map(() => [] as number[])
  const boundaries = mesh.vertices.map(() => [] as number[])
  const irregular = new Set<number>()
  const split = new Map<string, number>()
  const vertices = mesh.vertices.slice()
  for (const [key, uses] of table) {
    const { a, b, opposite } = uses[0]
    neighbors[a].push(b)
    neighbors[b].push(a)
    if (uses.length === 1) {
      boundaries[a].push(b)
      boundaries[b].push(a)
    }
    if (uses.length > 2) {
      irregular.add(a)
      irregular.add(b)
    }
    const sum = add(mesh.vertices[a], mesh.vertices[b])
    split.set(key, vertices.length)
    vertices.push(
      uses.length === 2
        ? add(mul(sum, 3 / 8), mul(add(mesh.vertices[opposite], mesh.vertices[uses[1].opposite]), 1 / 8))
        : mul(sum, 0.5),
    )
  }
  mesh.vertices.forEach((point, i) => {
    if (irregular.has(i)) return
    const border = boundaries[i]
    const around = neighbors[i]
    if (border.length === 2) {
      vertices[i] = add(mul(point, 0.75), mul(add(mesh.vertices[border[0]], mesh.vertices[border[1]]), 0.125))
    } else if (!border.length && around.length >= 3) {
      const beta = around.length === 3 ? 3 / 16 : 3 / (8 * around.length)
      const sum = around.reduce((p, v) => add(p, mesh.vertices[v]), [0, 0, 0] as XYZ)
      vertices[i] = add(mul(point, 1 - around.length * beta), mul(sum, beta))
    }
  })
  const triangles: number[] = []
  for (let i = 0; i < mesh.triangles.length; i += 3) {
    const [a, b, c] = mesh.triangles.slice(i, i + 3)
    const ab = split.get(edgeKey(a, b))!,
      bc = split.get(edgeKey(b, c))!,
      ca = split.get(edgeKey(c, a))!
    triangles.push(a, ab, ca, b, bc, ab, c, ca, bc, ab, bc, ca)
  }
  return { vertices, triangles }
}
function mirror(
  mesh: EditableMesh,
  { axis, offset, bisect, side }: Extract<MeshModifier, { kind: 'mirror' }>,
): EditableMesh {
  const vertices = mesh.vertices.slice()
  const planeDist = (p: XYZ) => {
    const d = (p[axis] - offset) * side
    return Math.abs(d) < 1e-7 ? 0 : d
  }
  const cuts = new Map<string, number>()
  if (bisect) {
    vertices.forEach((p, i) => {
      if (planeDist(p) !== 0 || p[axis] === offset) return
      vertices[i] = p.slice() as XYZ
      vertices[i][axis] = offset
    })
  } else requireFaceBudget((mesh.triangles.length / 3) * 2)
  function intersection(a: number, b: number, da: number, db: number) {
    if (da === 0) return a
    if (db === 0) return b
    const key = edgeKey(a, b)
    const existing = cuts.get(key)
    if (existing !== undefined) return existing
    const p = add(vertices[a], mul(sub(vertices[b], vertices[a]), da / (da - db)))
    p[axis] = offset
    const id = vertices.push(p) - 1
    cuts.set(key, id)
    return id
  }
  const kept: number[] = []
  for (let i = 0; i < mesh.triangles.length; i += 3) {
    const face = mesh.triangles.slice(i, i + 3)
    if (!bisect) {
      kept.push(...face)
      continue
    }
    const distances = face.map((id) => planeDist(vertices[id]))
    if (distances.every((d) => d <= 0)) continue
    const polygon: number[] = []
    for (let j = 0; j < 3; j++) {
      const k = (j + 1) % 3
      if (distances[j] >= 0) polygon.push(face[j])
      if (distances[j] * distances[k] < 0)
        polygon.push(intersection(face[j], face[k], distances[j], distances[k]))
    }
    for (let j = 1; j + 1 < polygon.length; j++) kept.push(polygon[0], polygon[j], polygon[j + 1])
    requireFaceBudget((kept.length / 3) * 2)
  }
  if (!kept.length) throw Error('镜像裁切后没有保留网格，请检查平面位置和保留侧')
  const mapped = new Map<number, number>()
  function reflected(i: number) {
    if (bisect && planeDist(vertices[i]) === 0) return i
    const existing = mapped.get(i)
    if (existing !== undefined) return existing
    const p = vertices[i].slice() as XYZ
    p[axis] = 2 * offset - p[axis]
    const next = vertices.push(p) - 1
    mapped.set(i, next)
    return next
  }
  const result = kept.slice()
  for (let i = 0; i < kept.length; i += 3)
    result.push(reflected(kept[i]), reflected(kept[i + 2]), reflected(kept[i + 1]))
  return compact({ vertices, triangles: result })
}
export function meshAfterModifiers(base: EditableMesh, modifiers: MeshModifier[]) {
  let mesh = base
  for (const modifier of modifiers) {
    if (!modifier.enabled) continue
    if (modifier.kind === 'mirror') mesh = mirror(mesh, modifier)
    else for (let i = 0; i < modifier.levels; i++) mesh = subdivide(mesh)
  }
  return mesh
}
