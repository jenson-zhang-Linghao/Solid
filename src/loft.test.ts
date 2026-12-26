import { topology } from './topology'
import { beforeAll, it, expect } from 'vitest'
import { build, ready, decode, encode, dependencies, removeBranch, type Part } from './model'
import { blankSketch, drawCurve, solve, degrees } from './sketch'
import { loftPlan, loftVolume } from './loft'
import { unsupportedStep } from './step'
import reducer from '../examples/reducer.json'
import transition from '../examples/transition.json'
beforeAll(async () => {
  await ready
})
const sample = (part: unknown = reducer) => decode(JSON.stringify(part)).part
function check(p: Part, vol: number) {
  const m = build(p)
  expect(loftVolume(loftPlan(p.features.at(-1)!, p.features))).toBeCloseTo(vol, 4)
  expect(m.solids).toBe(1)
  expect(Math.abs(m.volume / vol - 1)).toBeLessThan(0.0005)
  expect(unsupportedStep(p)).toBeUndefined()
}
const disc = (a: number, b: number, h = 60) =>
  Math.PI * ((h * (a * a + a * b + b * b)) / 3 + 12 * a * a + 14 * b * b)
it('generates eccentric reducers on parallel planes with independent end lengths', () => {
  const p = sample()
  check(p, disc(42, 24) - disc(39, 21))
  const f = p.features[3]
  expect(loftPlan(f, p.features).eccentricity).toBe(18)
  f.p.wall = 0
  check(p, disc(42, 24))
  const s = p.features[2].sketch!
  s.rules.find((r) => r.kind === 'x')!.value = -12
  s.rules.find((r) => r.kind === 'radius')!.value = 16
  p.features[2].sketch = solve(s)
  p.features[1].p.offset = 82
  check(decode(encode(p)).part, disc(42, 16, 82))
})
it('supports reversed section order, tilted parallel and anti-parallel planes', () => {
  const p = sample()
  const f = p.features[3]
  f.sketchId = 3
  f.endSketchId = 1
  f.p.inlet = 14
  f.p.outlet = 12
  const target = disc(42, 24) - disc(39, 21)
  check(p, target)
  p.features[0].planeId = 2
  p.features[0].p.offset = -60
  p.features.unshift(p.features.splice(1, 1)[0])
  Object.assign(p.features[0].p, { tilt: -28, azimuth: 62 })
  check(p, target)
  delete p.features[1].planeId
  p.features[1].p.offset = 0
  p.features[0].p.tilt = 180
  check(p, target)
})
it('links both profile sketches and their planes to patterns and deletion', () => {
  const p = sample()
  expect(dependencies(p.features).parents.get(4)).toEqual([1, 3])
  p.features.push({ id: 5, kind: 'linear', name: '阵列', sourceId: 4, p: { axis: 0, step: 120, count: 2 } })
  expect(build(p).solids).toBe(2)
  p.features[1].off = true
  expect([...dependencies(p.features).disabled]).toEqual([2, 3, 4, 5])
  expect(removeBranch(p, 2).features).toHaveLength(1)
  expect(build(p).volume).toBe(0)
})
it('uses concentric circle pairs for independently drawn inside diameters', () => {
  const p = sample()
  for (const [i, x, r] of [
    [0, 0, 36],
    [2, 18, 20],
  ]) {
    const f = p.features[i]
    f.sketch = drawCurve(f.sketch!, 'disk', [
      [x, 0],
      [x + r, 0],
    ])
  }
  expect(() => build(p)).toThrow(/内壁/)
  p.features[3].p.wall = 0
  check(p, disc(42, 24) - disc(36, 20))
})
it('lofts rectangular and circular profiles with shared corner ordering', () => {
  const p = sample(transition)
  expect(degrees(p.features[0].sketch!)).toBe(0)
  const m = build(p)
  expect(m.solids).toBe(1)
  check(p, 51292.1972582314)
  const f = p.features[3]
  f.sketchId = 3
  f.endSketchId = 1
  f.p.inlet = 12
  f.p.outlet = 8
  expect(build(p).volume).toBeCloseTo(m.volume, 2)
  f.p = { inlet: 0, outlet: 0, wall: 0 }
  p.features[2].sketch = drawCurve(blankSketch(), 'rect', [
    [25, 14],
    [-25, -14],
  ])
  check(p, (60 * (90 * 64 + 4 * 70 * 46 + 50 * 28)) / 6)
})
it('rejects ambiguous sections, bad sketch references, nonparallel planes and excessive wall thickness', () => {
  const p = sample(),
    f = p.features[3]
  f.endSketchId = 1
  expect(() => build(p)).toThrow(/不同/)
  f.endSketchId = 2
  expect(() => build(p)).toThrow(/终点截面/)
  f.endSketchId = 3
  f.p.wall = 24
  expect(() => build(p)).toThrow(/壁厚/)
  f.p.wall = 0
  p.features[1].p.offset = 0
  expect(() => build(p)).toThrow(/共面/)
  Object.assign(p.features[1].p, { tilt: 12, azimuth: 0 })
  expect(() => build(p)).toThrow(/平行/)
  p.features[1].p = { plane: 1, offset: 40 }
  p.features[0].sketch = drawCurve(blankSketch(), 'line', [
    [1, 0],
    [2, 10],
  ])
  expect(() => build(p)).toThrow(/未闭合/)
})

it('keeps two rectangular ducts aligned across a change in first edge and drawn direction', () => {
  const p = sample(transition)
  p.features[2].sketch = drawCurve(blankSketch(), 'rect', [
    [9, 11],
    [-21, -9],
  ])
  const outer = (w: number, h: number, x: number, y: number) =>
    8 * w * h + 12 * x * y + 10 * (2 * w * h + w * y + x * h + 2 * x * y)
  const vol = outer(90, 64, 30, 20) - outer(84, 58, 24, 14)
  check(p, vol)
  const s = p.features[2].sketch!
  s.curves.unshift(s.curves.pop()!)
  check(p, vol)
})
it('rejects nonrectangular quadrilaterals, nonconcentric circles and invalid lengths', () => {
  const p = sample()
  const f = p.features[0]
  f.sketch = drawCurve(f.sketch!, 'disk', [
    [1, 0],
    [4, 0],
  ])
  expect(() => build(p)).toThrow(/同心/)
  f.sketch = drawCurve(blankSketch(), 'rect', [
    [0, 0],
    [15, 20],
  ])
  f.sketch.rules = []
  f.sketch.points[1][0] = 5
  expect(() => build(p)).toThrow(/矩形/)
  p.features.at(-1)!.p.outlet = -2
  expect(() => build(p)).toThrow(/直段/)
})

it('preserves complete transition and collar seams for face and edge selection', () => {
  const shape = build(sample())
  const topo = topology(shape)
  expect(new Set(shape.ids)).toEqual(new Set([4]))
  expect(topo.faces).toHaveLength(8)
  expect(topo.edges).toHaveLength(8)
  expect(topo.edges.every((e) => e.segments.length === 192)).toBe(true)
  const square = topology(build(sample(transition)))
  expect(square.faces).toHaveLength(20)
})

it('binds a downstream cut to the loft cap and moves it along with the outlet', () => {
  const p = sample()
  p.features[3].p.wall = 0
  p.features.push(
    {
      id: 5,
      name: '端面草图',
      kind: 'sketch',
      p: { plane: 1, offset: 0 },
      face: { owner: 4, sign: 1 },
      sketch: drawCurve(blankSketch(), 'disk', [
        [18, 0],
        [25, 0],
      ]),
    },
    { id: 6, name: '端面孔', kind: 'profileCut', p: { h: 8 }, sketchId: 5, baseId: 4, reverse: true },
  )
  const a = build(p)
  expect(a.sketchOffsets![5]).toBe(74)
  expect(Math.abs(a.volume / (disc(42, 24) - Math.PI * 7 ** 2 * 8) - 1)).toBeLessThan(0.0005)
  p.features[3].p.outlet = 20
  expect(build(p).sketchOffsets![5]).toBe(80)
})
