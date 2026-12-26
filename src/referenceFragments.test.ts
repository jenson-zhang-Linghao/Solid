import { beforeAll, expect, it } from 'vitest'
import { build, decode, encode, newPart, ready, type Feature } from './model'
import { topology, surfaceKey } from './topology'
import { edgeKey } from './project'
import { photoFaces } from './photoFaces'
import { planeFrame } from './frame'
import { sourceOptions, copyProjection, resolveProjection } from './projection'
import { blankSketch } from './sketch'

beforeAll(() => ready)
const base: Feature = { id: 1, kind: 'base', name: '底板', p: { w: 80, d: 50, h: 12 } }
const cutter: Feature = {
  id: 2,
  kind: 'box',
  name: '分割工具',
  newBody: true,
  p: { plane: 1, x: 0, y: 0, w: 12, d: 70, offset: -1, h: 25 },
}
const cut: Feature = {
  id: 3,
  kind: 'bodyBoolean',
  name: '分割',
  targetBody: 1,
  toolBody: 2,
  p: { mode: 2, keep: 2 },
}
const split = { ...newPart(), features: [base, cutter, cut] }
const whole = { ...newPart(), features: [base] }

it('不同高度的平行斜面不会按投影位置混作同一组', () => {
  const data = topology({
    pos: new Float32Array([0, 0, 0, 2, 0, 2, 0, 2, 0, 4, 5, 0, 6, 5, 2, 4, 7, 0]),
    index: new Uint32Array([0, 1, 2, 3, 4, 5]),
    ids: new Int32Array([1, 1]),
  })
  expect(data.surfaces.size).toBe(0)
  expect(data.resolveSurface('1/n-7071,0,7071@0,500,500')).toBeUndefined()
})

it('列出可重选的共面外侧片段，恢复后原锚点跨合并和法向位移解析', () => {
  const before = topology(build(split))
  expect(before.resolveSurface('1/1/1')).toBeUndefined()
  const choices = [...before.surfaces].filter(([id]) => id.startsWith('1/1/1@'))
  expect(choices).toHaveLength(2)
  const [key, face] = choices[0]
  const sketch: Feature = {
    id: 4,
    name: '片段草图',
    kind: 'sketch',
    p: { plane: 1, offset: 0 },
    face: face.support,
    sketch: blankSketch(),
  }
  expect(() =>
    build({ ...split, features: [...split.features, { ...sketch, face: { owner: 1, sign: 1 } }] }),
  ).toThrow('支撑面已消失或分裂')
  const repaired = decode(encode({ ...split, features: [...split.features, sketch] })).part
  expect(build(repaired).sketchOffsets?.[4]).toBeCloseTo(12)
  const thicker = { ...base, p: { ...base.p, h: 16 } }
  const merged = build({ ...whole, features: [thicker, sketch] })
  expect(merged.sketchOffsets?.[4]).toBeCloseTo(16)
  expect(topology(merged).resolveSurface(key)?.area).toBeCloseTo(4000)
})

it('片段直边投影使用实际端点，合并后仍能解析，抹掉锚点时要求重选', () => {
  const mesh = build(split)
  const topo = topology(mesh)
  const reference = { pos: mesh.pos, edges: topo.edges, bounds: mesh.bounds, selectable: topo.projectable }
  const basis = planeFrame(1)
  const options = sourceOptions(reference, basis)
  const entry = [...options.values()].find(
    (candidate) =>
      candidate.type === 'line' &&
      candidate.source.anchor &&
      candidate.a[1] === candidate.b[1] &&
      Math.max(candidate.a[0], candidate.b[0]) < 0 &&
      Math.abs(candidate.a[0] - candidate.b[0]) === 34,
  )
  expect(entry).toBeDefined()
  const ref = entry!.source
  const sketch = copyProjection(blankSketch(), entry!, true, true)
  expect(
    Object.values(resolveProjection(sketch, basis, mesh.bounds!, topo.projectable).points).every(
      (p) => p[0] < 0,
    ),
  ).toBe(true)
  const merged = build(whole)
  const expanded = resolveProjection(sketch, basis, merged.bounds!, topology(merged).projectable)
  expect(
    Object.values(expanded.points)
      .map((p) => p[0])
      .sort((a, b) => a - b),
  ).toEqual([-40, 40])
  const widened = build({ ...split, features: [base, { ...cutter, p: { ...cutter.p, w: 60 } }, cut] })
  expect(topology(widened).projectable.get(edgeKey(ref))).toBeUndefined()
})

it('两个材质引用合并到同一面时都需要重选', () => {
  const shape = build(split)
  const index = photoFaces(shape, topology(shape))
  const selected = [...index.byKey].filter(([key]) => key.startsWith('1/surface/1/1@'))
  expect(selected).toHaveLength(2)
  const bindings = selected.map(([face], i) => ({ face, material: i + 1 }))
  expect(index.assignments(bindings).size).toBe(2)
  const merged = build(whole)
  const after = photoFaces(merged, topology(merged))
  expect(after.assignments(bindings).size).toBe(0)
  expect(after.assignments(bindings.slice(0, 1)).size).toBe(1)
  expect(selected[0][0]).toEqual(
    expect.stringContaining(surfaceKey(selected[0][1].support!, 1).split('/').slice(1).join('/')),
  )
})
