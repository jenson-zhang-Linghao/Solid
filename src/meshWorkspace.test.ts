import { beforeAll, expect, it } from 'vitest'
import { build, ready } from './model'
import { decode, encode, newPart, type Part } from './project'
import {
  copyMesh,
  extrudeMeshRegion,
  meshAfterModifiers,
  meshBounds,
  meshRegion,
  moveMeshVertex,
} from './meshGeometry'
import { meshInstances } from './meshNodes'
import {
  addMeshNode,
  emptyMeshGraph,
  removeMeshNode,
  validateMeshGraph,
  type EditableMesh,
  type MeshGraph,
  type MeshModifier,
} from './meshSpec'

beforeAll(() => ready)
const plate: Part = {
  ...newPart(),
  name: '网格测试块',
  features: [{ kind: 'base', name: '矩形体', id: 1, p: { w: 80, d: 50, h: 22 } }],
}
const solid = () => copyMesh(build(plate))
const subdiv: MeshModifier = { id: 1, kind: 'subdivide', enabled: true, levels: 1 }
const mirror: MeshModifier = {
  id: 2,
  kind: 'mirror',
  enabled: true,
  axis: 0,
  offset: 11,
  bisect: true,
  side: 1,
}
function isClosed({ triangles }: EditableMesh) {
  const edges = new Map<string, { count: number; balance: number }>()
  for (let i = 0; i < triangles.length; i += 3) {
    for (let j = 0; j < 3; j++) {
      const a = triangles[i + j],
        b = triangles[i + ((j + 1) % 3)]
      const key = Math.min(a, b) + '/' + Math.max(a, b)
      const edge = edges.get(key) ?? { count: 0, balance: 0 }
      edge.count++
      edge.balance += Math.sign(a - b)
      edges.set(key, edge)
    }
  }
  return [...edges.values()].every(({ count, balance }) => count === 2 && balance === 0)
}
function top(mesh: EditableMesh) {
  const tris = mesh.triangles
  for (let i = 0; i < tris.length; i += 3)
    if (tris.slice(i, i + 3).every((v) => mesh.vertices[v][2] === 22)) return i / 3
  throw Error('找不到顶面')
}

it('复制顶点并编辑单点，来源尺寸、网格和特征保持原样', () => {
  const shape = build(plate)
  const mesh = copyMesh(shape)
  const [x, y, z] = mesh.vertices[0]
  const moved = moveMeshVertex(mesh, 0, [x + 3, y + 1, z])
  expect(moved.vertices[0]).toEqual([x + 3, y + 1, z])
  expect(mesh.vertices[0]).toEqual([x, y, z])
  const neighbor = mesh.triangles[1]
  expect(() => moveMeshVertex(mesh, 0, mesh.vertices[neighbor])).toThrow('压扁')
  expect(copyMesh(shape)).toEqual(mesh)
  expect(build(plate).volume).toBe(80 * 50 * 22)
})
it('共面三角形作为一个选区挤出，边界成侧壁且网格仍封闭', () => {
  const base = solid()
  const region = meshRegion(base, top(base))
  expect(region.faces).toHaveLength(2)
  expect(region.border).toHaveLength(4)
  const next = extrudeMeshRegion(base, region, 8)
  expect(next.triangles.length / 3).toBe(20)
  expect(meshBounds(next).hi[2]).toBe(30)
  expect(isClosed(next)).toBe(true)
  expect(meshBounds(base).hi[2]).toBe(22)
})
it('复制支持开放曲面，挤出时保留外缘', () => {
  const data = build({
    ...newPart(),
    features: [
      {
        id: 1,
        kind: 'surfacePatch',
        name: '面',
        p: {},
        boundary: {
          corners: [
            [0, 0, 0],
            [40, 0, 0],
            [40, 25, 0],
            [0, 25, 0],
          ],
        },
      },
    ],
  })
  const mesh = copyMesh(data)
  expect(mesh.triangles.length).toBeGreaterThan(0)
  expect(meshBounds(mesh).hi[2]).toBe(0)
  const next = extrudeMeshRegion(mesh, meshRegion(mesh, 0), 4)
  expect(meshBounds(next).hi[2]).toBeCloseTo(4, 4)
})
it('停用修改器恢复上游结果，裁切镜像焊合接缝且重排改变结果', () => {
  const mesh = solid()
  expect(meshAfterModifiers(mesh, [{ ...subdiv, enabled: false }])).toBe(mesh)
  const smooth = meshAfterModifiers(mesh, [subdiv])
  expect(smooth.triangles.length).toBe(mesh.triangles.length * 4)
  const symmetric = meshAfterModifiers(mesh, [mirror])
  const bounds = meshBounds(symmetric)
  expect((bounds.lo[0] + bounds.hi[0]) / 2).toBeCloseTo(11)
  expect(isClosed(symmetric)).toBe(true)
  const first = meshAfterModifiers(mesh, [subdiv, mirror])
  const second = meshAfterModifiers(mesh, [mirror, subdiv])
  expect(first).not.toEqual(second)
  expect(isClosed(first) && isClosed(second)).toBe(true)
  expect(mesh.triangles.length / 3).toBe(12)
})
it('几何节点接受数值与向量连接并按链组合线性和网格实例', () => {
  let graph = emptyMeshGraph()
  for (const kind of ['linear', 'number', 'vector', 'grid'] as const)
    graph = addMeshNode(graph, kind, [100, 45, 0])
  graph.nodes[0] = { ...graph.nodes[0], inputs: { mesh: 0, count: 2, step: 3 } }
  const instances = meshInstances(graph, 12)
  expect(instances).toHaveLength(18)
  expect(instances[1].position).toEqual([100, 45, 0])
  expect(instances[3].position).toEqual([100, 0, 0])
  const unlinked = removeMeshNode(graph, 1)
  expect(meshInstances(unlinked, 12)).toHaveLength(6)
  expect(unlinked.nodes.find((node) => node.kind === 'grid')!.inputs?.mesh).toBe(0)
})
it('环形重复绕 CAD 轴旋转，完整一圈避免首尾重叠', () => {
  const graph: MeshGraph = {
    output: 4,
    nodes: [{ id: 4, kind: 'radial', axis: 2, angle: 360, radius: 40, count: 4, rotate: true }],
  }
  const poses = meshInstances(graph, 12)
  expect(poses).toHaveLength(4)
  expect(poses[0].position).toEqual([40, 0, 0])
  expect(poses[1].position[1]).toBeCloseTo(40)
  expect(poses[1].rotation[2]).toBeCloseTo(Math.SQRT1_2)
  expect(poses[3].position[1]).toBeCloseTo(-40)
})
it('拒绝跨类型、循环和超出预览预算的节点输出', () => {
  let graph = addMeshNode(addMeshNode(emptyMeshGraph(), 'linear', [100, 45, 0]), 'grid', [100, 45, 0])
  graph.nodes[0] = { ...graph.nodes[0], inputs: { mesh: 2 } }
  expect(() => validateMeshGraph(graph)).toThrow('循环')
  graph.nodes[0] = { ...graph.nodes[0], inputs: { count: 2 } }
  expect(() => validateMeshGraph(graph)).toThrow('类型错误')
  graph = { nodes: [{ id: 1, kind: 'grid', rows: 100, columns: 100, step: [100, 45, 0] }], output: 1 }
  expect(() => meshInstances(graph, 12)).toThrow('256')
})
it('同时保存副本、堆栈和节点，重开并修改参数特征时保持副本独立', () => {
  const mesh = solid()
  const saved = {
    mesh,
    modifiers: [subdiv, mirror],
    graph: addMeshNode(emptyMeshGraph(), 'linear', [100, 60, 0]),
  }
  const reopened = decode(encode({ ...plate, meshCopy: saved })).part
  expect(reopened.meshCopy).toEqual(saved)
  expect(build(reopened).volume).toBe(build(plate).volume)
  const thicker = { ...reopened, features: [{ ...plate.features[0], p: { w: 80, d: 50, h: 33 } }] }
  expect(build(thicker).volume).toBe(80 * 50 * 33)
  expect(thicker.meshCopy).toEqual(saved)
  expect(decode(encode(plate)).part.meshCopy).toBeUndefined()
})
