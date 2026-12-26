import { beforeAll, it, expect } from 'vitest'
import {
  build,
  ready,
  decode,
  encode,
  dependencies,
  newPart,
  defaults,
  removeBranch,
  type Part,
} from './model'
import { blankSketch, degrees, solve } from './sketch'
import { planeFrame } from './frame'
import sample from '../examples/linked-plate.json'
import { outerProjection, projectReference, copyProjection } from './projection'
import { topology } from './topology'

beforeAll(async () => {
  await ready
})
function linked(kind: 'box' | 'circle' = 'box') {
  const p: Part = {
    ...newPart(),
    features: [{ id: 1, name: '底座', kind, p: { ...defaults[kind], w: 80, d: 40, h: 10 } }],
  }
  if (kind === 'circle') p.features[0].p = { ...defaults.circle, h: 10, r: 12 }
  const m = build(p),
    data = topology(m)
  const face = { owner: 1, sign: 1 }
  const ref = { bounds: m.bounds, pos: m.pos, edges: data.edges, selectable: data.selectable }
  expect(projectReference(ref, 1).edges.every((e) => !e.source)).toBe(true)
  const { edges } = projectReference(ref, 1, face, 1)
  expect(edges).toHaveLength(kind === 'box' ? 4 : 1)
  expect(outerProjection(edges)).toHaveLength(edges.length)
  const sketch = edges.reduce((s, e) => copyProjection(s, e, false, true), blankSketch())
  expect(degrees(sketch)).toBe(0)
  p.features.push(
    { id: 2, name: '投影草图', kind: 'sketch', p: { ...defaults.sketch }, face, sketch },
    { id: 3, name: '凸台', kind: 'profileBoss', sketchId: 2, p: { h: 5 } },
  )
  return decode(encode(p)).part
}
it('re-evaluates a projected loop and its attached profile without mutating the source document', () => {
  const p = linked()
  const original = p.features[1].sketch!
  expect(solve(original, { id: 1, to: [1, 2] }).points).toEqual(original.points)
  p.features[0].p.w = 120
  const m = build(p)
  expect(m.volume).toBeCloseTo(120 * 40 * 15, 5)
  expect(Object.values(m.resolvedSketches![2].points).every(([x]) => Math.abs(x) === 60)).toBe(true)
  expect(Object.values(original.points).every(([x]) => Math.abs(x) === 40)).toBe(true)
  delete p.features[1].face
  p.features[0].off = true
  expect([...dependencies(p.features).disabled]).toEqual([1, 2, 3])
  expect(removeBranch(p, 1).features).toHaveLength(0)
})
it('updates linked outer rims and rejects unsupported changes of projection', () => {
  const p = linked('circle')
  p.features[0].p.r = 20
  p.features[0].p.x = 9
  const m = build(p)
  const sketch = m.resolvedSketches![2]
  expect(sketch.curves[0].r).toBeCloseTo(20)
  expect(sketch.points[sketch.curves[0].a]).toEqual([9, 0])
  expect(m.volume / (Math.PI * 400 * 15)).toBeCloseTo(1, 3)
  delete p.features[1].face
  p.features[1].p.plane = 0
  expect(() => build(p)).toThrow(/不再是整圆/)
})
it('rejects missing edges, invalid references and duplicate bindings', () => {
  const p = linked()
  const a = p.features[1].sketch!.curves
  const ref = a[0].sourceEdge!
  a[0].sourceEdge = a[1].sourceEdge
  expect(() => build(p)).toThrow(/投影引用重复/)
  a[0].sourceEdge = { ...ref, owner: 3 }
  expect(() => build(p)).toThrow(/投影源边/)
  a[0].sourceEdge = ref
  p.features.splice(1, 0, { id: 4, kind: 'edgeBevel', name: '倒角', edges: [ref], p: { c: 1 } })
  expect(() => build(p)).toThrow(/已消失或分裂/)
})
it('keeps an oblique linked projection closed after a source edit and a new inclination', () => {
  const p = linked()
  p.features.splice(1)
  const mesh = build(p)
  const data = topology(mesh)
  const ref = { bounds: mesh.bounds, pos: mesh.pos, edges: data.edges, selectable: data.selectable }
  const { edges } = projectReference(ref, planeFrame(1, 32, -17))
  const top = edges.filter((e) => e.source && (e.source.a === 2 || e.source.b === 2))
  expect(top).toHaveLength(4)
  const sketch = top.reduce((s, e) => copyProjection(s, e, true, true), blankSketch())
  expect(Object.keys(sketch.points)).toHaveLength(4)
  p.features.push(
    { id: 2, name: '面', kind: 'plane', p: { plane: 1, offset: 10, tilt: 32, azimuth: -17 } },
    { id: 3, name: '投影', kind: 'sketch', planeId: 2, p: { ...defaults.sketch }, sketch },
  )
  p.features[0].p.w = 120
  p.features[1].p.tilt = 60
  p.features[1].p.azimuth = 0
  const result = build(decode(encode(p)).part).resolvedSketches![3]
  const xs = Object.values(result.points).map((pt) => pt[0])
  expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(60, 6)
  expect(degrees(result)).toBe(0)
  p.features[1].p.tilt = 90
  expect(() => build(p)).toThrow(/退化为点/)
})
it('reopens the linked plate example with all four source edges', () => {
  const p = decode(JSON.stringify(sample)).part
  expect(build(p).resolvedSketches![5].curves.filter((c) => c.sourceEdge)).toHaveLength(4)
})
