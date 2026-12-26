import { beforeAll, expect, it } from 'vitest'
import { build, ready } from './model'
import { photoFaces, cameraOf, restoreCamera } from './photoFaces'
import { decode, encode, newPart, type Part } from './project'
import { topology } from './topology'
import {
  dependsOn,
  initialMaterial,
  initialPhoto,
  removeNode,
  validateStudio,
  type StudioAppearance,
} from './studioSpec'
import type { Engine } from './engine'

beforeAll(() => ready)
const base: Part = {
  ...newPart(),
  features: [{ kind: 'base', id: 1, name: '实体', p: { w: 80, d: 50, h: 22 } }],
}
const camera = { angle: [0.7, 0.35, 0] as const, target: [4, -6, 12] as const, span: 135, zoom: 1.25 }
function scene(face = '1/surface/1/1'): StudioAppearance {
  return {
    photo: { ...initialPhoto(0), light: 52, keyPower: 64, fillPower: 83, exposure: -0.5, background: 4 },
    camera: { ...camera, angle: [...camera.angle], target: [...camera.target] },
    ratio: 3,
    size: 4096,
    materials: [initialMaterial(1)],
    faces: [{ face, material: 1 }],
    baseGraph: { nodes: [{ kind: 'value', id: 1, value: 0.7 }], output: { rough: 1 } },
  }
}
it('工程往返保留灯光、相机、节点和逐面绑定，旧工程继续可打开', () => {
  const shape = build(base)
  const part = decode(encode({ ...base, appearance: scene() })).part
  expect(part.appearance).toEqual(scene())
  expect(decode(encode(base)).part.appearance).toBeUndefined()
  expect(build(part).volume).toBe(shape.volume)
  expect(build(part).ids).toEqual(shape.ids)
})
it('拒绝类型错误、悬空和循环连线', () => {
  const draft = scene()
  const graph = draft.materials[0]
  graph.nodes.push({ id: 4, kind: 'mix', from: 5 }, { id: 5, kind: 'mix', from: 4 })
  expect(dependsOn(graph.nodes, 4, 5)).toBe(true)
  expect(() => validateStudio(draft)).toThrow('渲染材质节点无效')
  Object.assign(graph, removeNode(graph, 5))
  expect(graph.nodes.at(-1)).toEqual({ id: 4, kind: 'mix', from: undefined })
  expect(() => validateStudio(draft)).not.toThrow()
  graph.output.color = 2
  expect(() => validateStudio(draft)).toThrow('渲染材质节点无效')
  graph.output.color = 222
  expect(() => validateStudio(draft)).toThrow('渲染材质节点无效')
  graph.output.color = 1
  Object.assign(graph, removeNode(graph, 1))
  expect(graph.output.color).toBeUndefined()
  expect(() => validateStudio(draft)).not.toThrow()
})
it('拒绝不合法的相机、缺失库材质和重复面绑定', () => {
  const draft = scene()
  draft.camera.span = 0
  expect(() => validateStudio(draft)).toThrow('渲染相机无效')
  draft.camera.span = 100
  draft.faces.push({ ...draft.faces[0] })
  expect(() => validateStudio(draft)).toThrow('逐面材质无效')
  draft.faces.pop()
  draft.materials = []
  expect(() => validateStudio(draft)).toThrow('逐面材质无效')
})
it('拉伸厚度重建保持特征绑定，删除特征后找不到原来的面', () => {
  const old = build(base)
  const prior = photoFaces(old, topology(old))
  const key = '1/surface/1/1'
  expect(prior.byKey.get(key)?.offset).toBeCloseTo(22)
  const updated = build({ ...base, features: [{ ...base.features[0], p: { w: 80, d: 50, h: 33 } }] })
  const after = photoFaces(updated, topology(updated))
  expect(after.byKey.get(key)?.offset).toBeCloseTo(33)
  const deleted = build({ ...base, features: [] })
  expect(photoFaces(deleted, topology(deleted)).byKey.has(key)).toBe(false)
})
it('无法唯一匹配的离散面不会获得持久绑定，剖切盖面也不会获得绑定', () => {
  const data = {
    pos: new Float32Array([0, 0, 0, 5, 0, 0, 0, 0, 5, 0, 0, 0, 5, 0, 0, 0, 0, 5]),
    index: new Uint32Array([0, 1, 2, 3, 4, 5]),
    ids: new Int32Array([1, 1]),
  }
  expect(photoFaces(data as ReturnType<typeof build>, topology(data)).byKey.size).toBe(0)
  data.ids[1] = -100
  expect(photoFaces(data as ReturnType<typeof build>, topology(data)).byKey.size).toBe(1)
})
it('相机按画幅高度恢复世界范围，在不同预览尺寸下保持构图', () => {
  const saved = scene().camera
  let target = [0, 0, 0]
  const e = {
    angle: [0, 0],
    h: 350,
    zoom: 1,
    scale: 1,
    target: {
      fromArray: (v: number[]) => {
        target = [...v]
      },
      toArray: () => target,
    },
    draw: () => {},
    get ppu() {
      return this.scale * this.zoom
    },
  }
  const engine = e as unknown as Engine
  restoreCamera(engine, saved)
  expect(cameraOf(engine)).toEqual(saved)
  e.h *= 2
  e.scale *= 2
  expect(cameraOf(engine)).toEqual(saved)
})
