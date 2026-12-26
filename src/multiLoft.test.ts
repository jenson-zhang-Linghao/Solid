import { beforeAll, expect, it } from 'vitest'
import {
  build,
  ready,
  decode,
  encode,
  dependencies,
  removeBranch,
  loftIds,
  withLoftIds,
  historyPrefix,
  joinHistory,
} from './model'
import { loftPlan, loftVolume, orderSections } from './loft'
import { topology } from './topology'
import { blankSketch, drawCurve, solve } from './sketch'
import venturi from '../examples/venturi.json'
import adapter from '../examples/adapter.json'
beforeAll(async () => {
  await ready
})
const sample = (part: unknown = venturi) => decode(JSON.stringify(part)).part
const volume = (r = 18, z = 36, w = 3) => {
  const tube = (a: number, b: number, h: number) => Math.PI * h * w * (a + b - w)
  return tube(40, 40, 14) + tube(40, r, z) + tube(r, 18, 54 - z) + tube(18, 36, 62) + tube(36, 36, 12)
}
it('sews five stages with no internal caps, keeping all inner and outer seams', () => {
  const p = sample(),
    f = p.features[4]
  const plan = loftPlan(f, p.features)
  expect(plan.distances).toEqual([0, 36, 54, 116])
  expect(loftVolume(plan)).toBeCloseTo(volume(), 6)
  const shape = build(p)
  expect(shape.solids).toBe(1)
  expect(Math.abs(shape.volume / volume() - 1)).toBeLessThan(0.0003)
  const t = topology(shape)
  expect(t.faces).toHaveLength(12)
  expect(t.edges).toHaveLength(12)
  expect(t.surfaces.size).toBe(2)
})
it('propagates a resized and relocated throat to both spans and preserves cap cuts', () => {
  const p = sample()
  p.features.push(
    {
      id: 6,
      kind: 'sketch',
      name: '端面草图',
      p: { plane: 1, offset: 0 },
      face: { owner: 5, sign: 1 },
      sketch: drawCurve(blankSketch(), 'disk', [
        [34.5, 0],
        [35.5, 0],
      ]),
    },
    { id: 7, name: '盲孔', kind: 'profileCut', sketchId: 6, baseId: 5, reverse: true, p: { h: 6 } },
  )
  const old = build(p)
  const throat = p.features[1]
  throat.sketch!.rules.find((r) => r.kind === 'radius')!.value = 22
  throat.sketch = solve(throat.sketch!)
  throat.p.offset = 30
  const next = build(decode(encode(p)).part)
  expect(next.sketchOffsets![6]).toBe(128)
  expect(next.sketchOffsets![6]).toBe(old.sketchOffsets![6])
  expect(Math.abs(next.volume / (volume(22, 30) - 6 * Math.PI) - 1)).toBeLessThan(0.0003)
  expect(
    dependencies(p.features)
      .children(2)
      .map((v) => v.id),
  ).toEqual([5, 6, 7])
  p.features[2].off = true
  expect([...dependencies(p.features).disabled]).toEqual([3, 5, 6, 7])
  expect(build(p).volume).toBe(0)
  expect(removeBranch(p, 2).features.map((f) => f.id)).toEqual([1, 3, 4])
})
it('detects invalid, duplicate, folded and co-planar references without reordering the stored design', () => {
  const p = sample(),
    f = p.features[4]
  for (const ids of [[1], [2, 3, 2], [4], [0], [5], [6]]) {
    f.middleSketchIds = ids
    expect(() => build(p)).toThrow(/不同|中间截面/)
  }
  f.middleSketchIds = [3, 2]
  expect(() => build(p)).toThrow(/顺序/)
  expect(loftIds(f)).toEqual([1, 3, 2, 4])
  const sorted = withLoftIds(f, orderSections(loftIds(f), p.features))
  p.features[4] = sorted
  expect(build(p).solids).toBe(1)
  p.features[2].p.offset = 36
  expect(() => build(p)).toThrow(/共面/)
  p.features[2].p.offset = 54
  sorted.p.wall = 18
  expect(() => build(p)).toThrow(/喉部起点.*壁厚/)
})
it('rejects malformed arrays and non-loft references while loading files', () => {
  const p = sample()
  for (const ids of ['2', null, {}, [{}], ['2'], [false]]) {
    Object.assign(p.features[4], { middleSketchIds: ids })
    expect(() => sample(p)).toThrow(/中间截面/)
  }
  p.features[4].middleSketchIds = [2, 3]
  p.features[0].middleSketchIds = []
  expect(() => sample(p)).toThrow(/中间截面/)
})
it('reverses a mixed circular-rectangular-circular joint, including collars', () => {
  const p = sample(adapter)
  const old = build(p)
  const plan = loftPlan(p.features[3], p.features)
  expect(Math.abs(old.volume / loftVolume(plan) - 1)).toBeLessThan(0.0004)
  const flipped = withLoftIds(p.features[3], [3, 2, 1])
  flipped.p = { wall: 3, inlet: 12, outlet: 10 }
  p.features[3] = flipped
  expect(build(p).volume).toBeCloseTo(old.volume, 1)
  expect(loftVolume(loftPlan(flipped, p.features))).toBeCloseTo(loftVolume(plan), 6)
})
it('survives history insertion, descending planes, and restoration of a two-profile project', () => {
  const p = sample(),
    prefix = historyPrefix(p, 4)
  prefix.features.push({
    id: 6,
    kind: 'plane',
    name: '倾斜面',
    p: { plane: 1, offset: 20, tilt: 32, azimuth: 48 },
  })
  const full = joinHistory(p, 4, prefix)
  full.features.unshift(full.features.splice(4, 1)[0])
  for (const f of full.features.slice(1, 5)) f.planeId = 6
  const loft = full.features[5]
  const reverse = withLoftIds(loft, orderSections([4, 2, 3, 1], full.features))
  expect(loftIds(reverse)).toEqual([4, 3, 2, 1])
  full.features[5] = { ...reverse, p: { wall: 3, inlet: 12, outlet: 14 } }
  expect(Math.abs(build(full).volume / volume() - 1)).toBeLessThan(0.0003)
  full.features[5] = withLoftIds(loft, [1, 4])
  expect(encode(full)).not.toContain('middleSketchIds')
  expect(build(full).solids).toBe(1)
})

it('joins concentric annuli with a different bore on every intermediate plane', () => {
  const p = sample()
  const f = p.features[4]
  f.p.wall = 0
  const inner = [35, 14, 12, 33]
  const outer = [40, 18, 18, 36]
  const solid = ([a, b, c, d]: number[]) => {
    const between = (r: number, t: number, h: number) => (Math.PI * h * (r * r + r * t + t * t)) / 3
    return Math.PI * (a * a * 14 + d * d * 12) + between(a, b, 36) + between(b, c, 18) + between(c, d, 62)
  }
  for (const [i, r] of inner.entries()) {
    const section = p.features[i]
    section.sketch = drawCurve(section.sketch!, 'disk', [
      [0, 0],
      [r, 0],
    ])
    if (i === 1) expect(() => build(p)).toThrow(/同心圆环/)
  }
  const expected = solid(outer) - solid(inner)
  expect(loftVolume(loftPlan(f, p.features))).toBeCloseTo(expected, 6)
  const shape = build(decode(encode(p)).part)
  expect(shape.solids).toBe(1)
  expect(Math.abs(shape.volume / expected - 1)).toBeLessThan(0.0003)
})

it('rejects a skew middle plane and orders against resolved face positions, not raw offsets', () => {
  const p = sample()
  const f = p.features[4]
  p.features[2].p.plane = 0
  expect(() => build(p)).toThrow(/喉部终点.*平行/)
  p.features[2].p.plane = 1
  const offsets = { 2: 77, 3: 41 }
  const ids = orderSections(loftIds(f), p.features, offsets)
  expect(ids).toEqual([1, 3, 2, 4])
  const plan = loftPlan(withLoftIds(f, ids), p.features, offsets)
  expect(plan.distances).toEqual([0, 41, 77, 116])
})
