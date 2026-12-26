import { it, beforeAll, expect } from 'vitest'
import { build, decode, encode, ready, dependencies, removeBranch, canCopy, type Part } from './model'
import { radialSlots, radialVolume } from './radial'
import { unsupportedStep } from './step'
import cap from '../examples/radial-cap.json'
import dish from '../examples/radial-dish.json'

beforeAll(async () => {
  await ready
})
const load = (a: unknown) => decode(JSON.stringify(a)).part
const noRibs = (p: Part) => build({ ...p, features: p.features.filter((f) => f.kind !== 'radialRib') })
it('uses one turn without a duplicate and both sector endpoints', () => {
  const c = load(cap),
    d = load(dish)
  expect(radialSlots(c.features.at(-1)!).map((s) => s.member.p.azimuth)).toEqual([30, 90, 150, 210, 270, 330])
  const slots = radialSlots(d.features.at(-1)!)
  expect(slots.map((s) => s.member.p.azimuth)).toEqual([
    225, 258.75, 292.5, 326.25, 0, 33.75, 67.5, 101.25, 135,
  ])
  expect(slots.filter((s) => s.skipped).map((s) => s.index)).toEqual([5])
})
it('follows changes to the cap and clips the ends to arcs', () => {
  const p = load(cap)
  expect(unsupportedStep(p)).toBeUndefined()
  for (const wall of [3, 4, 6]) {
    p.features[1].p.wall = wall
    const m = build(p),
      r = m.ribs![7]
    expect(m.solids).toBe(1)
    expect(r.base).toBe(46 - wall - 17)
    expect(r.clearance).toBe(28 - wall - 14)
    expect(r.added).toBeLessThan(r.base * 3 * 14 * 6)
    expect((m.volume - noRibs(p).volume) / r.added).toBeCloseTo(1, 3)
  }
  expect(build(p, true, 7).ids).toContain(-100)
})
it('checks the actual radial interval, not the entire diameter', () => {
  const p = load(dish),
    f = p.features.at(-1)!
  f.arcPattern = undefined
  f.p.azimuth = 180
  expect(build(p).solids).toBe(1)
  f.p.azimuth = 0
  expect(() => build(p)).toThrow(/偏心安装孔/)
  f.p.inner = 39
  expect(build(p).solids).toBe(1)
  f.p.inner = 8
  expect(() => build(p)).toThrow(/中心通孔/)
})
it('identifies interference with floor features and neighboring positions', () => {
  const p = load(cap),
    f = p.features.at(-1)!
  f.p.inner = 13
  expect(() => build(p)).toThrow(/座柱/)
  f.p.inner = 17
  f.p.azimuth = 0
  expect(() => build(p)).toThrow(/安装孔/)
  f.p.azimuth = 30
  f.arcPattern!.angle = 10
  expect(() => build(p)).toThrow(/第 2 位.*第 1 位/)
  f.arcPattern!.angle = 360
  p.features.push({ ...f, name: '重复筋', id: 8, arcPattern: undefined })
  expect(() => build(p)).toThrow(/重复筋.*重叠/)
})
it('tracks the conical wall, including after switching openings and restoring the floor', () => {
  const p = load(dish),
    f = p.features.at(-1)!
  for (const angle of [6, 10, 15]) {
    p.features[1].p.angle = angle
    const m = build(p),
      r = m.ribs![6]
    expect(m.solids).toBe(1)
    expect(r.top - r.base).toBeCloseTo(18 * Math.tan((angle * Math.PI) / 180))
    expect((m.volume - noRibs(p).volume) / r.added).toBeCloseTo(1, 3)
  }
  expect(canCopy(f)).toBe(false)
  p.features[2].through = true
  expect([...dependencies(p.features).disabled]).toEqual([4, 5, 6])
  expect(build(p).ribs).toEqual({})
  const q = decode(encode(p)).part
  q.features[2].through = false
  expect(q.features.at(-1)!.arcPattern?.skip).toEqual([5])
  expect(build(q).ribs![6].added).toBeGreaterThan(0)
  expect(removeBranch(q, 3).features).toHaveLength(2)
})
it('rotates about a translated center on every opening direction', () => {
  const p = load(cap)
  p.features.splice(2, 4)
  const [base, shell, rib] = p.features
  Object.assign(base.p, { x: 18, y: -7, offset: -10 })
  for (const plane of [0, 1, 2])
    for (const sign of [-1, 1]) {
      base.p.plane = shell.p.plane = plane
      shell.face!.sign = sign
      const m = build(p)
      expect(m.solids).toBe(1)
      expect(m.ribs![7].added).toBeCloseTo(6 * radialVolume(42, 42, 17, 3, 14))
      expect(build(p, true, rib.id).ids).toContain(-100)
    }
})
it('rejects invalid angles, skipped positions and impossible dimensions', () => {
  const p = load(cap),
    f = p.features.at(-1)!
  const initial = f.arcPattern!
  for (const change of [
    { count: 1 },
    { count: 33 },
    { angle: 0 },
    { angle: 361 },
    { skip: [0] },
    { skip: [1, 1] },
    { skip: [1, 2, 3, 4, 5, 6] },
  ]) {
    f.arcPattern = { ...initial, ...change }
    expect(() => build(p)).toThrow()
  }
  f.arcPattern = initial
  for (const [k, v] of [
    ['h', 25],
    ['inner', 0],
    ['inner', 42],
    ['azimuth', 361],
    ['thickness', 90],
  ] as const) {
    const q = structuredClone(p)
    q.features.at(-1)!.p[k] = v
    expect(() => build(q)).toThrow()
  }
})
