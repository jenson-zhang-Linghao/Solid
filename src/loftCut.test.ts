import { topology } from './topology'
import { beforeAll, expect, it } from 'vitest'
import {
  build,
  ready,
  decode,
  encode,
  removeBranch,
  dependencies,
  withLoftIds,
  loftIds,
  defaults,
  type Part,
} from './model'
import { loftPlan, loftVolume, throughLoft } from './loft'
import { unsupportedStep } from './step'
import { solve, drawCurve, blankSketch } from './sketch'
import tapered from '../examples/tapered-plate.json'
import pocket from '../examples/pocket.json'

beforeAll(async () => {
  await ready
})
const sample = (s: unknown = tapered) => decode(JSON.stringify(s)).part
const frustum = (a: number, b: number, h: number) => (Math.PI * h * (a * a + a * b + b * b)) / 3
const bore = (r = 11, h = 28, through = true) =>
  frustum(18, r, h - 16) + frustum(r, 7, 8) + (through ? Math.PI * 7 ** 2 * 8 : 0)
const stock = (w: number, d: number, h: number) =>
  (w * d - 9 ** 2 * (4 - Math.PI)) * h - 4 * Math.PI * (3.5 ** 2 * (h - 5) + 6 ** 2 * 5)
function check(p: Part, expected: number) {
  const m = build(p)
  expect(m.solids).toBe(1)
  expect(Math.abs(m.volume / expected - 1)).toBeLessThan(0.0005)
  expect(unsupportedStep(p)).toBeUndefined()
  return m
}
it('cuts all three tapered bores, preserves the bolt holes and tracks stock thickness', () => {
  const p = sample()
  const m = check(p, stock(160, 80, 28) - 3 * bore())
  expect(Math.abs(m.loftCuts![6].removed / bore() - 1)).toBeLessThan(0.0003)
  expect(m.loftCuts![6].outlet).toBe(9)
  p.features[0].p.h = 36
  const middle = p.features[3]
  middle.sketch!.rules.find((r) => r.kind === 'radius')!.value = 14
  middle.sketch = solve(middle.sketch!)
  const next = check(decode(encode(p)).part, stock(160, 80, 36) - 3 * bore(14, 36))
  expect(next.sketchOffsets![3]).toBe(36)
  expect(next.sketchOffsets![8]).toBe(36)
})
it('stops at the final plane or a finite straight extension and reverses without changing the cut', () => {
  const p = sample(),
    f = p.features[5]
  f.through = false
  check(p, stock(160, 80, 28) - 3 * bore(11, 28, false))
  f.p.outlet = 4
  const target = stock(160, 80, 28) - 3 * (bore() - Math.PI * 49 * 4)
  check(p, target)
  p.features[5] = { ...withLoftIds(f, loftIds(f).reverse()), p: { wall: 0, inlet: 4, outlet: 0 } }
  check(p, target)
  p.features[5].through = true
  check(p, stock(160, 80, 28) - 3 * bore())
})
it('cuts a rectangular-to-round pocket with a six millimetre floor', () => {
  const p = sample(pocket),
    f = p.features[4]
  const plan = loftPlan(f, p.features, { 3: 32 })
  const target = stock(130, 100, 32) - loftVolume(plan)
  check(p, target)
  f.through = true
  check(p, target - 6 * Math.PI * 21 ** 2)
})
it('keeps all loft-cut parents and disables the pattern while independent holes survive', () => {
  const p = sample()
  expect(dependencies(p.features).parents.get(6)).toEqual([1, 3, 4, 5])
  p.features[3].off = true
  expect([...dependencies(p.features).disabled]).toEqual([4, 6, 7])
  check(p, stock(160, 80, 28))
  check(removeBranch(p, 4), stock(160, 80, 28))
  p.features[0].off = true
  expect(build(p).volume).toBe(0)
})
it('rejects missing bases and invalid through flags even in serialized projects', () => {
  const p = sample()
  const f = p.features[5]
  delete f.baseId
  expect(() => sample(p)).toThrow(/基体/)
  f.baseId = 4
  expect(() => build(p)).toThrow(/基体/)
  f.baseId = 1
  Object.assign(f, { through: 1 })
  expect(() => sample(p)).toThrow(/方向/)
})
function simple() {
  const p = sample()
  p.features = p.features.slice(0, 6).filter((f) => f.id !== 2)
  for (const [i, z] of [
    [1, 22],
    [2, 16],
    [3, 8],
  ]) {
    const f = p.features[i]
    delete f.face
    f.p.offset = z
    f.sketch = drawCurve(blankSketch(), 'disk', [
      [0, 0],
      [10, 0],
    ])
  }
  return p
}
it('never accepts a missed, total or disjoint copied cut', () => {
  const p = simple()
  for (const f of p.features.filter((f) => f.sketch))
    f.sketch = drawCurve(blankSketch(), 'disk', [
      [210, 0],
      [220, 0],
    ])
  expect(() => build(p)).toThrow(/未切入/)
  for (const f of p.features.filter((f) => f.sketch))
    f.sketch = drawCurve(blankSketch(), 'disk', [
      [0, 0],
      [110, 0],
    ])
  expect(() => build(p)).toThrow(/整个实体/)
  const q = simple()
  q.features.push({ id: 7, name: '阵列', kind: 'linear', sourceId: 6, p: { axis: 0, count: 2, step: 200 } })
  expect(() => build(q)).toThrow(/阵列.*未切入/)
})
it('extends a tilted tool in both directions and respects a retained core', () => {
  const p = simple(),
    f = p.features.at(-1)!
  f.p.wall = 2
  const m = build(p)
  expect(m.solids).toBe(2)
  expect(Math.abs(m.loftCuts![6].removed / (28 * Math.PI * 36) - 1)).toBeLessThan(0.0003)
  p.features.splice(1, 0, {
    id: 9,
    kind: 'plane',
    name: '倾斜面',
    p: { ...defaults.plane, offset: 0, tilt: 20, azimuth: 0 },
  })
  for (const s of p.features.filter((s) => s.sketch)) s.planeId = 9
  f.p.wall = 0
  const tool = throughLoft(loftPlan(f, p.features), [-80, -40, 0], [80, 40, 28])
  expect(tool.inlet).toBeGreaterThan(0)
  expect(tool.outlet).toBeGreaterThan(0)
  check(p, 160 * 80 * 28 - (28 * 100 * Math.PI) / Math.cos(Math.PI / 9))
})

it('keeps the taper and straight walls as three selectable faces on every copy', () => {
  const shape = build(sample())
  const topo = topology(shape)
  expect(topo.faces.filter((f) => f.owner === 6)).toHaveLength(3)
  expect(topo.faces.filter((f) => f.owner === 7)).toHaveLength(6)
})
it('clips only the display along the bore axis, regardless of section order', () => {
  const p = sample(pocket)
  const normal = build(p)
  const view = build(p, true, 6)
  expect(view.volume).toBeCloseTo(normal.volume, 6)
  expect(view.ids.includes(-100)).toBe(true)
  expect(view.index.length).toBeLessThan(normal.index.length)
  const f = p.features[4]
  p.features[4] = withLoftIds(f, loftIds(f).reverse())
  const reverse = build(p, true, 6)
  for (const shape of [view, reverse])
    expect(Math.max(...shape.pos.filter((_, i) => i % 3 === 2))).toBeLessThan(0.001)
})
