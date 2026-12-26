import { beforeAll, it, expect } from 'vitest'
import { build, ready, decode, encode, defaults, newPart, type Part } from './model'
import { topology, planeAxis } from './topology'
import { shellPlan } from './shell'
import { unsupportedStep } from './step'
import { blankSketch, drawCurve } from './sketch'
import box from '../examples/draft-case.json'
import cone from '../examples/conical-sleeve.json'

beforeAll(async () => {
  await ready
})
const sample = (s: unknown) => decode(JSON.stringify(s)).part
const rad = (angle: number) => (angle * Math.PI) / 180
const close = (actual: number, expected: number) =>
  expect(Math.abs(actual / expected - 1)).toBeLessThan(0.001)
const block = (w: number, d: number, h: number, t: number) =>
  (h * (w * d + 4 * (w + t) * (d + t) + (w + 2 * t) * (d + 2 * t))) / 6
const frustum = (r: number, s: number, h: number) => (Math.PI * h * (r * r + r * s + s * s)) / 3
function prism(): Part {
  return {
    ...newPart(),
    features: [
      {
        id: 1,
        name: '毛坯',
        kind: 'box',
        p: { ...defaults.box, x: 15, y: -12, w: 80, d: 52, h: 30, offset: 7 },
      },
      { id: 2, name: '拔模', kind: 'draft', face: { owner: 1, sign: -1 }, p: { plane: 1, angle: 6 } },
      {
        id: 3,
        name: '抽壳',
        kind: 'shell',
        face: { owner: 1, sign: 1 },
        p: { plane: 1, wall: 3, bottom: 7 },
      },
    ],
  }
}
it('maintains the perpendicular offset for every face and opening direction on an off-centre block', () => {
  const p = prism(),
    [, draft, shell] = p.features
  for (const [plane, w, d, h] of [
    [0, 80, 30, 52],
    [1, 80, 52, 30],
    [2, 52, 30, 80],
  ])
    for (const sign of [-1, 1])
      for (const neutral of [-1, 1])
        for (const reverse of [true, false]) {
          draft.p.plane = shell.p.plane = plane
          shell.face!.sign = sign
          draft.face!.sign = neutral
          draft.reverse = reverse
          const m = build(p)
          const t = Math.tan(rad(6)) * (reverse ? 1 : -1)
          const delta = 3 / Math.cos(rad(6))
          const floorInset = delta - t * (neutral === sign ? h - 7 : 7)
          const openingInset = delta - t * (neutral === sign ? 0 : h)
          const report = m.shells![3]
          expect(report.taper!.inset).toBeCloseTo(delta, 10)
          expect(report.width).toBeCloseTo(w - 2 * openingInset, 8)
          expect(report.taper!.far[1]).toBeCloseTo(d - 2 * floorInset, 8)
          const cavity = block(w - 2 * openingInset, d - 2 * openingInset, h - 7, openingInset - floorInset)
          expect(report.removed).toBeCloseTo(cavity, 6)
          close(m.volume, block(w, d, h, t * h) - cavity)
          expect(m.solids).toBe(1)
          const face = topology(m).surfaces.get([3, plane, sign].join('/'))!
          expect(face.area).toBeCloseTo((w - 2 * floorInset) * (d - 2 * floorInset), 2)
          expect(face.offset).toBe(sign > 0 ? [-14, 7, -25][plane] + 7 : [38, 37, 55][plane] - 7)
          const [lo, hi] = m.bounds![3]
          expect(lo[planeAxis[plane]]).toBe(hi[planeAxis[plane]])
          expect(build(p, true, 3).ids).toContain(-100)
        }
})
it('maintains two parallel cones and opens both ends regardless of selection order', () => {
  const p = sample(cone),
    [base, draft, shell] = p.features
  expect(unsupportedStep(p)).toBeUndefined()
  for (const plane of [0, 1, 2])
    for (const sign of [-1, 1]) {
      base.p.plane = draft.p.plane = shell.p.plane = plane
      Object.assign(base.p, { offset: -18, x: 21, y: -7 })
      shell.face!.sign = sign
      const m = build(p),
        r = 50 - 64 * Math.tan(rad(18)),
        q = 4 / Math.cos(rad(18))
      expect(m.solids).toBe(1)
      expect(m.bounds![3]).toBeUndefined()
      expect(m.shells![3].width).toBeCloseTo(2 * ((sign > 0 ? 50 : r) - q), 6)
      expect(m.shells![3].removed).toBeCloseTo(frustum(50 - q, r - q, 64), 5)
      close(m.volume, frustum(50, r, 64) - frustum(50 - q, r - q, 64))
      const topo = topology(m)
      expect(topo.surfaces.size).toBe(2)
      expect(new Set(topo.triangleFaces.filter((s) => s.owner === 3)).size).toBe(1)
    }
})
it('allows a thicker bottom to preserve a cavity that would close at the narrow end', () => {
  const p = sample(cone),
    [, draft, shell] = p.features
  draft.p.angle = 35
  shell.p.wall = 6
  expect(() => build(p)).toThrow(/另一端/)
  shell.through = false
  shell.p.bottom = 12
  const m = build(p)
  const r = 50 - 64 * Math.tan(rad(35)),
    q = 6 / Math.cos(rad(35))
  close(m.volume, frustum(50, r, 64) - frustum(50 - q, r + 12 * Math.tan(rad(35)) - q, 52))
  expect(topology(m).surfaces.get('3/1/1')!.offset).toBe(12)
  shell.p.bottom = 1
  expect(() => build(p)).toThrow(/内底面/)
  shell.face!.sign = -1
  expect(() => build(p)).toThrow(/开口处/)
})
it('caps the cutting tool extension near a cone apex and keeps the narrow end open', () => {
  const p = sample(cone),
    shell = p.features[2]
  shell.p.wall = (50 - 64 * Math.tan(rad(18)) - 0.1) * Math.cos(rad(18))
  const m = build(p)
  expect(m.shells![3].taper!.far[0]).toBeCloseTo(0.2)
  expect(m.solids).toBe(1)
})
it('rebuilds floor holes, bosses and mirrors through angle changes, opening changes and reload', () => {
  const p = sample(box),
    [, draft, shell] = p.features
  expect(unsupportedStep(p)).toBeUndefined()
  for (const [angle, wall, b] of [
    [10, 3.5, 8],
    [15, 4, 11],
    [6, 5, 0],
    [9, 5, 12],
  ]) {
    draft.p.angle = angle
    shell.through = !b
    shell.p.wall = wall
    if (b) shell.p.bottom = b
    const m = build(decode(encode(p)).part),
      t = Math.tan(rad(angle)),
      q = wall / Math.cos(rad(angle)) - t * b
    const cavity = block(116 - 2 * q, 74 - 2 * q, 40 - b, (40 - b) * t)
    const detail = b ? Math.PI * (4 * 14 * (36 - 2.4 ** 2) - 2 * (36 * (b - 4) + 81 * 4)) : 0
    close(m.volume, block(116, 74, 40, 40 * t) - cavity + detail)
    expect(m.shells![3].removed).toBeCloseTo(cavity, 5)
    expect(m.sketchOffsets![4]).toBe(b || undefined)
    expect(m.sketchOffsets![12]).toBe(b || undefined)
    expect(m.solids).toBe(1)
  }
})
it('falls back to straight walls on draft suppression and rejects incompatible features', () => {
  const p = prism(),
    [, draft, shell] = p.features
  draft.off = true
  expect(build(p).shells![3].taper).toBeUndefined()
  draft.off = false
  delete shell.p.bottom
  expect(build(p).shells![3].bottom).toBe(3)
  shell.p.wall = 30
  expect(() => build(p)).toThrow(/壁厚/)
  shell.p.wall = 3
  shell.p.plane = 0
  expect(() => build(p)).toThrow(/重选开口面/)
  expect(() =>
    shellPlan(shell, p.features, [
      [0, 0, 0],
      [1, 1, 1],
    ]),
  ).toThrow(/拔模方向/)
  shell.p.plane = 1
  p.features.splice(2, 0, { id: 4, name: '预加工', kind: 'cut', p: { ...defaults.cut } })
  expect(() => build(p)).toThrow(/抽壳之后/)
})
it('supports a reversed sketch extrusion and a negative opening with offset', () => {
  const p = prism(),
    [base, , shell] = p.features
  Object.assign(base, { kind: 'profileBoss', sketchId: 4, p: { h: 18 }, reverse: true })
  p.features.unshift({
    id: 4,
    kind: 'sketch',
    name: '草图',
    p: { plane: 1, offset: 8 },
    sketch: drawCurve(blankSketch(), 'rect', [
      [-16, -20],
      [24, 10],
    ]),
  })
  shell.face!.sign = -1
  const m = build(p)
  expect(topology(m).surfaces.get('3/1/-1')!.offset).toBe(1)
  expect(m.shells![3].depth).toBe(11)
})

it('updates the wall limit as the linked floor moves along the taper', () => {
  const p = sample(cone),
    shell = p.features[2]
  const r = 50 - 64 * Math.tan(rad(18))
  const fixed = r * Math.cos(rad(18))
  expect(build(p).shells![3].taper!.limit).toBeCloseTo(fixed, 8)
  shell.through = false
  const linked = fixed / (1 - Math.sin(rad(18)))
  expect(build(p).shells![3].taper!.limit).toBeCloseTo(linked, 8)
  shell.p.wall = linked - 0.5
  expect(build(p).solids).toBe(1)
  shell.p.wall = linked + 0.5
  expect(() => build(p)).toThrow(/内底面.*法向壁厚极限/)
  shell.p.wall = 4
  shell.p.bottom = 8
  expect(build(p).shells![3].taper!.limit).toBeCloseTo(fixed + 8 * Math.sin(rad(18)), 8)
  shell.face!.sign = -1
  expect(build(p).shells![3].taper!.limit).toBeCloseTo(fixed, 8)
})

it('measures normal thickness directly on every inner flank of the finished mesh', () => {
  const p = sample(box)
  for (const angle of [5, 10, 22]) {
    p.features[1].p.angle = angle
    const m = build(p)
    const sides = topology(m).faces.filter((face) => face.owner === 3 && face.plane === undefined)
    expect(sides).toHaveLength(4)
    // At each vertex the smallest signed distance to the four infinite
    // outer planes is the normal wall thickness, even at the mitred corners.
    for (const side of sides) {
      const vertices = new Set(side.triangles.flatMap((i) => Array.from(m.index.slice(3 * i, 3 * i + 3))))
      for (const i of vertices) {
        const [x, y, z] = m.pos.slice(i * 3, i * 3 + 3)
        const distance =
          Math.min(58 - Math.abs(x), 37 - Math.abs(z)) * Math.cos(rad(angle)) + y * Math.sin(rad(angle))
        expect(distance).toBeCloseTo(3.5, 4)
      }
    }
  }
})
