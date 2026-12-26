import { drawCurve, blankSketch } from './sketch'
import { it, expect, beforeAll } from 'vitest'
import {
  build,
  ready,
  decode,
  encode,
  defaults,
  newPart,
  dependencies,
  removeBranch,
  canCopy,
  type Part,
} from './model'
import { topology } from './topology'
import { unsupportedStep } from './step'
import box from '../examples/instrument-case.json'
import cap from '../examples/cylinder-cap.json'
beforeAll(async () => {
  await ready
})
const sample = (s: unknown) => decode(JSON.stringify(s)).part
const pi = Math.PI
const close = (value: number, expected: number) => expect(Math.abs(value / expected - 1)).toBeLessThan(0.001)
const volume = (w: number, h: number, t: number) =>
  (w * 86 - (4 - pi) * 100) * h -
  ((w - 2 * t) * (86 - 2 * t) - (4 - pi) * (10 - t) ** 2) * (h - t) +
  4 * 11 * pi * (36 - 2.4 ** 2) -
  7 * t * 3.5 ** 2 * pi
it('rebuilds a filleted enclosure and floor-mounted posts after editing thickness and stock', () => {
  const p = sample(box)
  expect(unsupportedStep(p)).toBeUndefined()
  for (const [w, h, t] of [
    [132, 38, 3],
    [144, 48, 5],
    [150, 40, 2.5],
  ]) {
    p.features[0].p.w = w
    p.features[0].p.h = h
    p.features[2].p.wall = t
    const m = build(decode(encode(p)).part)
    expect(m.solids).toBe(1)
    expect(m.shells![3].radii).toEqual(Array(4).fill(10 - t))
    expect(m.sketchOffsets![4]).toBeCloseTo(t)
    expect(m.ids).toContain(11)
    close(m.volume, volume(w, h, t))
    const cut = build(p, true, 3)
    expect(cut.volume).toBe(m.volume)
    expect(cut.ids).toContain(-100)
  }
})
it('tracks inner diameter, hole depth and boss placement on a cap', () => {
  const p = sample(cap)
  for (const t of [4, 6, 2.5]) {
    p.features[1].p.wall = t
    const m = build(p)
    expect(m.solids).toBe(1)
    expect(m.sketchOffsets![3]).toBe(t)
    expect(m.sketchOffsets![5]).toBe(t)
    close(
      m.volume,
      pi * (46 ** 2 * 28 - (46 - t) ** 2 * (28 - t) - 6 * 3.5 ** 2 * t + (14 ** 2 - 8 ** 2) * 10),
    )
  }
})
function prism(): Part {
  return {
    ...newPart(),
    features: [
      {
        id: 1,
        name: '外壳',
        kind: 'box',
        p: { ...defaults.box, w: 80, d: 52, h: 30, x: 15, y: -12, offset: 7 },
      },
      { id: 2, name: '抽壳', kind: 'shell', p: { plane: 1, wall: 3 }, face: { owner: 1, sign: 1 } },
    ],
  }
}
it('places the floor on the opposite side of all six translated openings', () => {
  const p = prism()
  const [lo, hi] = [
    [-14, 7, -25],
    [38, 37, 55],
  ]
  // View coordinates by plane index are -Y, Z, X.
  for (const plane of [0, 1, 2])
    for (const sign of [-1, 1]) {
      const f = p.features[1]
      f.p.plane = plane
      f.face!.sign = sign
      const m = build(p)
      const surfaces = topology(m).surfaces
      const floor = surfaces.get([2, plane, sign].join('/'))!
      expect(floor.offset).toBe(sign > 0 ? lo[plane] + 3 : hi[plane] - 3)
      expect(surfaces.get([1, plane, sign].join('/'))!.offset).toBe(sign > 0 ? hi[plane] : lo[plane])
      const interior = [52, 30, 80].reduce((v, s, i) => v * (s - (i === plane ? 3 : 6)), 1)
      expect(m.volume).toBeCloseTo(80 * 52 * 30 - interior, 5)
      expect(m.shells![2].removed).toBe(interior)
      expect(build(p, true, 2).ids).toContain(-100)
    }
})
it('retains both cylindrical end selections on each translated principal plane', () => {
  const p = prism()
  const [base, f] = p.features
  base.kind = 'circle'
  base.p = { ...defaults.circle, x: -5, y: 8, h: 50, r: 20, offset: -19 }
  for (const plane of [0, 1, 2])
    for (const sign of [-1, 1]) {
      base.p.plane = f.p.plane = plane
      f.face!.sign = sign
      const m = build(p)
      const floor = topology(m).surfaces.get([2, plane, sign].join('/'))!
      expect(floor.offset).toBe(sign > 0 ? -16 : 28)
      close(m.volume, pi * (400 * 50 - 289 * 47))
      expect(m.shells![2].circular).toBe(true)
      expect(m.shells![2].width).toBeCloseTo(34)
    }
})
it('accepts both rectangular and circular reverse sketch extrusions', () => {
  const p = prism()
  const [base, f] = p.features
  p.features.unshift({ id: 3, kind: 'sketch', name: '草图', p: { plane: 1, offset: 8 } })
  Object.assign(base, { kind: 'profileBoss', sketchId: 3, p: { h: 18 }, reverse: true })
  const s = p.features[0]
  s.sketch = drawCurve(blankSketch(), 'rect', [
    [-16, -20],
    [24, 10],
  ])
  const m = build(p)
  expect(m.volume).toBeCloseTo(40 * 30 * 18 - 34 * 24 * 15)
  expect(m.bounds![f.id][0][1]).toBe(-7)
  s.sketch = drawCurve(blankSketch(), 'disk', [
    [10, 10],
    [26, 10],
  ])
  close(build(p).volume, pi * (256 * 18 - 169 * 15))
  s.sketch = drawCurve(s.sketch, 'disk', [
    [10, 10],
    [12, 10],
  ])
  expect(() => build(p)).toThrow(/实心圆/)
})
it('offsets individual outer corners and lets an inner fillet shrink to a sharp corner', () => {
  const p = prism()
  p.features.splice(1, 0, {
    id: 3,
    name: '左前圆角',
    kind: 'edgeRound',
    edges: [{ owner: 1, a: -1, b: 3 }],
    p: { r: 7 },
  })
  const m = build(p)
  expect(m.shells![2].radii).toEqual([0, 0, 4, 0])
  p.features[2].p.wall = 7
  expect(build(p).shells![2].radii).toEqual([0, 0, 0, 0])
  p.features[2].p.plane = 2
  expect(() => build(p)).toThrow(/开口方向/)
})
it('rejects excessive wall values in all three dimensions, invalid faces and a changed base', () => {
  const p = prism()
  const [base, f] = p.features
  for (const wall of [0, -2, 26, 40, NaN]) {
    f.p.wall = wall
    expect(() => build(p)).toThrow(/壁厚/)
  }
  f.p.wall = 3
  f.p.plane = 0
  base.p.h = 6
  expect(() => build(p)).toThrow(/壁厚/)
  f.p.plane = 1
  base.p.h = 3
  expect(() => build(p)).toThrow(/壁厚/)
  base.kind = 'circle'
  base.p = { ...defaults.circle }
  f.p.plane = 0
  expect(() => build(p)).toThrow(/重选开口面/)
  f.face!.sign = 0
  expect(() => build(p)).toThrow(/引用无效/)
  delete f.face
  expect(() => build(p)).toThrow(/开口面/)
})
it('does not replace arbitrary solids or an existing cut with the bounding box', () => {
  const part = prism()
  part.features.splice(1, 0, { id: 5, kind: 'cut', name: '预加工', p: { ...defaults.cut, x: 15, y: -12 } })
  expect(() => build(part)).toThrow(/抽壳之后/)
  part.features[1] = { id: 5, kind: 'circle', name: '附加圆柱', p: { ...defaults.circle, x: 90 } }
  expect(() => build(part)).toThrow(/单个/)
  part.features[1].off = true
  expect(build(part).solids).toBe(1)
})
it('suppresses and removes dependent floor features but keeps independent front vents', () => {
  const p = sample(box)
  const shell = p.features[2]
  expect(canCopy(shell)).toBe(false)
  shell.off = true
  const graph = dependencies(p.features)
  expect([...graph.disabled]).toEqual([3, 4, 5, 6, 7, 8])
  expect(removeBranch(p, 3).features.map((f) => f.id)).toEqual([1, 2, 9, 10, 11])
  expect(build(p).shells).toEqual({})
  shell.off = false
  shell.face!.sign = -1
  expect(() => build(p)).toThrow(/重选支撑面/)
  expect(removeBranch(p, 1).features).toHaveLength(0)
})
it('computes the legacy four-corner option on a single box', () => {
  const p = prism()
  p.features.splice(1, 0, { id: 3, kind: 'round', name: '四角圆角', p: { r: 9 } })
  const m = build(p)
  expect(unsupportedStep(p)).toBeUndefined()
  expect(m.shells![2].radii).toEqual([6, 6, 6, 6])
  close(m.volume, (80 * 52 - 81 * (4 - pi)) * 30 - (74 * 46 - 36 * (4 - pi)) * 27)
})
