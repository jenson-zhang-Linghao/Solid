import { historyPrefix, joinHistory, nextFeatureId } from './project'
import { blankSketch, drawCurve } from './sketch'
import flange from '../examples/flange.json'
import { beforeAll, it, expect } from 'vitest'
import {
  build,
  ready,
  decode,
  encode,
  newPart,
  defaults,
  dependencies,
  removeBranch,
  type Part,
  type Feature,
  type EdgeRef,
} from './model'
import { topology } from './topology'
import driven from '../examples/driven-plate.json'
beforeAll(async () => {
  await ready
})
const plate = () => decode(JSON.stringify(driven)).part
const finish = (edges: EdgeRef[], round = true, id = 5): Feature => ({
  id,
  name: '边处理',
  kind: round ? 'edgeRound' : 'edgeBevel',
  p: round ? { r: 2 } : { c: 2 },
  edges,
})
it('finishes the requested straight edge on all twelve sides without changing other corners', () => {
  const p = plate()
  const mesh = build(p)
  const edges = [...topology(mesh).selectable.values()].filter((edge) => edge.ref?.b)
  expect(edges).toHaveLength(12)
  for (const e of edges)
    for (const round of [true, false]) {
      const changed = build({ ...p, features: [...p.features, finish([e.ref!], round)] })
      const loss = round ? 4 - Math.PI : 2
      expect((mesh.volume - changed.volume) / e.length).toBeCloseTo(loss, 2)
      expect(changed.solids).toBe(1)
    }
})
it('persists two references through thickness changes and follows suppression and branch deletion', () => {
  const p = plate()
  p.features.push(
    finish([
      { owner: 2, a: 1, b: 3 },
      { owner: 2, a: -1, b: 3 },
    ]),
  )
  p.features[1].p.h = 16
  const before = build({ ...p, features: p.features.slice(0, -1) })
  const after = build(decode(encode(p)).part)
  expect((before.volume - after.volume) / 32).toBeCloseTo(4 - Math.PI, 2)
  expect(removeBranch(p, 2).features.length).toBe(1)
  p.features[1].off = true
  expect(dependencies(p.features).disabled.has(5)).toBe(true)
})
it('supports both circular rims on cylinders in all three orientations', () => {
  for (const plane of [0, 1, 2]) {
    const p: Part = {
      ...newPart(),
      features: [
        { id: 1, kind: 'circle', name: '圆盘', p: { ...defaults.circle, plane, x: 3, y: 4, r: 40, h: 10 } },
      ],
    }
    const mesh = build(p)
    const t = topology(mesh)
    expect(t.selectable.size).toBe(2)
    for (const e of t.selectable.values())
      for (const round of [true, false]) {
        const shape = build({ ...p, features: [...p.features, finish([e.ref!], round)] })
        const delta = mesh.volume - shape.volume
        expect(delta).toBeGreaterThan(round ? 208 : 487)
        expect(delta).toBeLessThan(round ? 217 : 498)
        expect(shape.solids).toBe(1)
      }
  }
})
it('rejects duplicate, stale and oversized edge references', () => {
  const p = plate(),
    ref = { owner: 2, a: 1, b: 2 }
  const f = finish([ref, ref])
  p.features.push(f)
  expect(() => build(p)).toThrow(/重复/)
  f.edges = [ref]
  f.p.r = 11
  expect(() => build(p)).toThrow(/范围/)
  f.edges = [{ owner: 2, a: 2, b: 0 }]
  expect(() => build(p)).toThrow(/重选/)
})

it('rebuilds a six hole flange including both rims, through bore and counterbores', () => {
  const part = decode(JSON.stringify(flange)).part
  const original = build(part)
  expect(original.solids).toBe(1)
  expect(original.volume).toBeGreaterThan(79000)
  expect(original.volume).toBeLessThan(80800)
  part.features[0].p.r = 60
  part.features[4].p.x = 42
  part.features[4].p.diameter = 8
  const enlarged = build(part)
  expect(enlarged.volume).toBeGreaterThan(119000)
  expect(enlarged.solids).toBe(1)
  part.features[4].p.x = 56
  expect(() => build(part)).toThrow(/边界/)
})
it('tracks the direction and depth of counterbores and 90 degree countersinks', () => {
  for (const plane of [0, 1, 2])
    for (const sign of [-1, 1])
      for (const form of [1, 2, 3]) {
        const p = plate()
        const base = build(p)
        const drill: Feature = {
          id: 5,
          name: '孔',
          kind: 'drill',
          face: { owner: 2, sign },
          p: { ...defaults.drill, plane, form, diameter: 4, head: 8, h: 6, depth: 3, y: plane === 1 ? 0 : 5 },
        }
        p.features.push(drill)
        const mesh = build(p)
        const removed = 24 + (form === 2 ? 36 : form === 3 ? 32 / 3 : 0)
        expect((base.volume - mesh.volume) / Math.PI).toBeCloseTo(removed, 1)
        drill.p.h = 90
        expect(() => build(p)).toThrow(/过深/)
      }
})
it('revolves around a movable construction line, with partial and reversed sweeps', () => {
  const profile = drawCurve(blankSketch(), 'rect', [
    [5, 0],
    [10, 12],
  ])
  const sketch = drawCurve(
    profile,
    'line',
    [
      [0, 0],
      [0, 20],
    ],
    true,
  )
  const axis = sketch.curves.at(-1)!
  const p: Part = {
    ...newPart(),
    features: [
      { id: 1, kind: 'sketch', name: '草图', p: { ...defaults.sketch }, sketch },
      { id: 2, name: '旋转', kind: 'revolveBoss', axisId: axis.id, sketchId: 1, p: { angle: 180 } },
    ],
  }
  for (const reverse of [true, false]) {
    p.features[1].reverse = reverse
    const s = build(p)
    expect(s.volume / (Math.PI * 450)).toBeCloseTo(1, 3)
    const heights = s.pos.filter((_, i) => i % 3 === 1)
    expect(reverse ? Math.min(...heights) : Math.max(...heights)).toBeCloseTo(0)
  }
  sketch.points[axis.a][0] = 7
  sketch.points[axis.b!][0] = 7
  expect(() => build(p)).toThrow(/跨越/)
})

it('inserts at the rollback position without mutating the original or reusing an ID', () => {
  const doc = decode(JSON.stringify(flange)).part
  const prefix = historyPrefix(doc, 3)
  expect(nextFeatureId(prefix)).toBe(7)
  const added: Feature = { id: 7, name: '中间基准面', kind: 'plane', p: { ...defaults.plane } }
  const joined = joinHistory(doc, 3, { ...prefix, features: [...prefix.features, added] })
  expect(joined.features.map((f) => f.id)).toEqual([1, 2, 3, 7, 4, 5, 6])
  expect(build(joined).volume).toBeCloseTo(build(doc).volume, 4)
  expect(doc.features.length).toBe(6)
  const conflict = historyPrefix(doc, 1)
  conflict.features = [{ ...conflict.features[0], p: { ...conflict.features[0].p, r: 10 } }]
  expect(() => build(joinHistory(doc, 1, conflict))).toThrow(/边界/)
})
it('blocks overlapping bolt patterns, and two opposing bevels that consume a thin wall', () => {
  const p = decode(JSON.stringify(flange)).part
  p.features[5].p.angle = 15
  expect(() => build(p)).toThrow(/重叠/)
  const platePart = plate()
  platePart.features[1].p.h = 3
  platePart.features.push(
    finish(
      [
        { owner: 2, a: 2, b: 3 },
        { owner: 2, a: -2, b: 3 },
      ],
      false,
    ),
  )
  expect(() => build(platePart)).toThrow(/重叠/)
})
