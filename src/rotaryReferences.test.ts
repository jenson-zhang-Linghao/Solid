import { beforeAll, expect, it } from 'vitest'
import { geometry } from './assemblyGeometry'
import { holesFor } from './DrawingPanel'
import { drawingTarget } from './drawing'
import { planeFrame } from './frame'
import {
  build,
  decode,
  defaults,
  edgeKey,
  encode,
  newPart,
  ProjectionFailure,
  ready,
  type Feature,
} from './model'
import { copyProjection, sourceOptions, rebindProjection } from './projection'
import { blankSketch, arcData } from './sketch'
import { topology } from './topology'

beforeAll(() => ready)

const circle: Feature = {
  id: 1,
  name: '圆柱',
  kind: 'circle',
  p: { plane: 1, x: 0, y: 0, r: 20, offset: 0, h: 16 },
}
const box: Feature = {
  id: 2,
  name: '缺口工具',
  kind: 'box',
  newBody: true,
  p: { plane: 1, x: 20, y: 0, w: 10, d: 9, offset: -1, h: 18 },
}
const boolean: Feature = {
  id: 3,
  name: '缺口',
  kind: 'bodyBoolean',
  targetBody: 1,
  toolBody: 2,
  p: { mode: 2, keep: 2 },
}
const stock = { ...newPart(), features: [circle, box, boolean] }
const radius = (r: number) => ({ ...stock, features: [{ ...circle, p: { ...circle.p, r } }, box, boolean] })
const secondNotch = (x: number) => ({
  ...stock,
  features: [...stock.features, { ...box, id: 4, p: { ...box.p, x } }, { ...boolean, id: 5, toolBody: 4 }],
})
const getContext = (part: typeof stock) => {
  const shape = build(part),
    data = topology(shape)
  return {
    shape,
    data,
    reference: { pos: shape.pos, edges: data.edges, bounds: shape.bounds, selectable: data.projectable },
  }
}
const openTop = (data: ReturnType<typeof topology>) =>
  [...data.projectable.values()].find((e) => e.ref?.arc?.open && e.ref.arc.side === 1)!

it('圆弧关联随半径更新，锚点被切掉后显式重选并保留草图编号', () => {
  const old = getContext(stock)
  const edge = openTop(old.data)
  expect(edge?.ref?.arc?.surface.kind).toBe('cylinder')
  const basis = planeFrame(1)
  const option = sourceOptions(old.reference, basis).get(edgeKey(edge.ref!))!
  expect(option.type).toBe('arc')
  const sketch = copyProjection(blankSketch(), option, true, true)
  const feature: Feature = { id: 6, name: '圆弧草图', kind: 'sketch', p: { plane: 1, offset: 0 }, sketch }
  const larger = radius(22)
  const part = decode(encode({ ...larger, features: [...larger.features, feature] })).part
  const result = build(part).resolvedSketches![6]
  const c = result.curves[0]
  expect(arcData(result.points[c.a], result.points[c.b!], result.points[c.via!]).r).toBeCloseTo(22, 4)
  const split = secondNotch(-20)
  expect(() => build({ ...split, features: [...split.features, feature] })).toThrow(ProjectionFailure)
  const prefix = getContext(split)
  expect(prefix.data.projectable.get(edgeKey(edge.ref!))).toBeUndefined()
  const replacement = openTop(prefix.data).ref!
  const refined = rebindProjection(sketch, basis, prefix.reference, new Map([[c.id, replacement]]))
  expect(refined.curves[0]).toEqual({ ...c, sourceEdge: replacement })
  expect(
    build(decode(encode({ ...split, features: [...split.features, { ...feature, sketch: refined }] })).part)
      .resolvedSketches![6].curves[0].sourceEdge,
  ).toEqual(replacement)
})

it('圆柱和拔模圆锥可提供配合轴，换角后同一圆锥面引用仍可解析', () => {
  const cylinder = { ...stock, features: [circle] }
  const cylinders = geometry(cylinder, '默认').refs
  const cylinderId = [...cylinders.keys()].find((key) => key.startsWith('face-axis:1/cylinder/'))!
  expect(cylinders.get(cylinderId)?.direction.map((v) => v + 0)).toEqual([0, 0, 1])
  const drafted = (angle: number) => ({
    ...cylinder,
    features: [
      circle,
      { id: 2, name: '圆锥拔模', kind: 'draft', p: { plane: 1, angle }, face: { owner: 1, sign: 1 } },
    ],
  })
  const cone = geometry(drafted(5), '默认').refs
  const coneId = [...cone.keys()].find((key) => key.startsWith('face-axis:2/cone/'))!
  expect(cone.get(coneId)?.direction.map((v) => v + 0)).toEqual([0, 0, 1])
  expect(
    geometry(drafted(9), '默认')
      .refs.get(coneId)
      ?.direction.map((v) => v + 0),
  ).toEqual([0, 0, 1])
  expect(cylinders.get(coneId)).toBeUndefined()
})

it('轴引用拒绝猜测分裂的面，可选面片锚点跨重建和合并解析', () => {
  const split = secondNotch(-20)
  const id = 'face-axis:1/cylinder/wall'
  expect(geometry(stock, '默认').refs.get(id)).toBeDefined()
  const refs = geometry(split, '默认').refs
  expect(refs.get(id)).toBeUndefined()
  const pieces = [...refs.keys()].filter((key) => key.startsWith(id + '@'))
  expect(pieces).toHaveLength(2)
  expect(new Set(pieces.map((key) => refs.get(key)?.label)).size).toBe(2)
  for (const key of pieces) expect(geometry(stock, '默认').refs.get(key)?.kind).toBe('axis')
})

it('锥形孔和阵列副本按实际位置索引，改孔径跟随，跳过副本时拒绝绑到相邻孔', () => {
  const plate: Feature = {
    ...box,
    id: 1,
    name: '锥孔板',
    newBody: false,
    p: { ...box.p, x: 0, w: 120, d: 40, offset: 0, h: 10 },
  }
  const drilled = (diameter: number, skip: number[] = []) => ({
    ...newPart(),
    features: [
      plate,
      {
        id: 2,
        kind: 'drill',
        name: '锥形通孔',
        p: { ...defaults.drill, form: 3, x: -32, diameter, head: 12 },
        through: true,
        face: { owner: 1, sign: 1 },
      },
      {
        id: 3,
        kind: 'linear',
        name: '孔阵列',
        p: { axis: 0, count: 3, step: 24 },
        pattern: { sources: [2], skip },
      },
    ],
  })
  const refs = geometry(drilled(6), '默认').refs
  expect(refs.get('face-axis:2/cylinder/shaft')).toBeDefined()
  expect(refs.get('face-axis:2/cone/entry')).toBeDefined()
  const pattern = [...refs.keys()].filter((key) => key.startsWith('face-axis:3/cone/'))
  expect(pattern).toHaveLength(2)
  const skipped = pattern.find((key) => refs.get(key)?.point[0] === -8)!
  const other = pattern.find((key) => refs.get(key)?.point[0] === 16)!
  expect(geometry(drilled(7), '默认').refs.get(skipped)).toBeDefined()
  const changed = geometry(drilled(7, [2]), '默认').refs
  expect(changed.get(skipped)).toBeUndefined()
  expect(changed.get(other)).toBeDefined()
})

it('圆弧标注跟随半径，锚点失联时可重新关联', () => {
  const old = getContext(stock)
  const edge = openTop(old.data)
  const key = edgeKey(edge.ref!)
  const annotation = { edge: key, view: 'top' as const }
  const larger = radius(22)
  const choices = holesFor(larger, build(larger))
  expect(drawingTarget(choices, annotation)?.radius).toBeCloseTo(22)
  const split = secondNotch(-20)
  const prefix = getContext(split)
  const newChoices = holesFor(split, prefix.shape)
  expect(drawingTarget(newChoices, annotation)).toBeUndefined()
  const replacement = edgeKey(openTop(prefix.data).ref!)
  expect(drawingTarget(newChoices, { ...annotation, edge: replacement })?.tip).toBeDefined()
})

it('圆弧圆角沿当前分段重建，并将失联报告为可修复引用', () => {
  const edge = openTop(getContext(stock).data)
  const finish: Feature = { id: 6, kind: 'edgeRound', name: '圆弧圆角', p: { r: 1.5 }, edges: [edge.ref!] }
  const rounded = build({ ...stock, features: [...stock.features, finish] })
  expect(rounded.volume).toBeLessThan(build(stock).volume)
  expect(rounded.finishEdges?.[6]?.[0]).toHaveProperty('arc')
  const larger = radius(22)
  expect(build({ ...larger, features: [...larger.features, finish] }).volume).toBeLessThan(
    build(larger).volume,
  )
  const split = secondNotch(-20)
  expect(() => build({ ...split, features: [...split.features, finish] })).toThrow(
    expect.objectContaining({ reference: 'finish', sketchId: 6 }),
  )
  const repaired = { ...finish, edges: [openTop(getContext(split).data).ref!] }
  expect(build({ ...split, features: [...split.features, repaired] }).volume).toBeLessThan(
    build(split).volume,
  )
})
