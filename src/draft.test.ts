import { beforeAll, it, expect } from 'vitest'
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
import { drawCurve, blankSketch } from './sketch'
import { topology } from './topology'
import { unsupportedStep } from './step'
import base from '../examples/drafted-base.json'
import hub from '../examples/drafted-hub.json'

beforeAll(async () => {
  await ready
})
const sample = (s: unknown) => decode(JSON.stringify(s)).part
const pi = Math.PI
const tan = (angle: number) => Math.tan((pi * angle) / 180)
const close = (actual: number, expected: number) =>
  expect(Math.abs(actual / expected - 1)).toBeLessThan(0.001)
// Simpson integration is exact for a linearly changing width and depth.
const block = (w: number, d: number, h: number, t: number) =>
  (h * (w * d + 4 * (w + t) * (d + t) + (w + 2 * t) * (d + 2 * t))) / 6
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
    ],
  }
}
it('fixes each of six possible neutral faces, preserving both original supports and assigning drafted sides', () => {
  const p = prism(),
    f = p.features[1]
  for (const [plane, w, d, h] of [
    [0, 80, 30, 52],
    [1, 80, 52, 30],
    [2, 52, 30, 80],
  ])
    for (const sign of [-1, 1])
      for (const reverse of [false, true]) {
        f.p.plane = plane
        f.face!.sign = sign
        f.reverse = reverse
        const m = build(p)
        const delta = h * tan(6) * (reverse ? 1 : -1)
        expect(m.volume).toBeCloseTo(block(w, d, h, delta), 0)
        expect(m.drafts![2].neutral).toEqual([w, d])
        const topo = topology(m)
        expect([...topo.surfaces.values()].filter((face) => !face.basis)).toHaveLength(2)
        expect([...topo.surfaces.values()].filter((face) => face.basis && face.owner === 2)).toHaveLength(4)
        expect(topo.surfaces.get([1, plane, sign].join('/'))!.area).toBeCloseTo(w * d, 3)
        expect(topo.surfaces.get([1, plane, -sign].join('/'))!.area).toBeCloseTo(
          (w + 2 * delta) * (d + 2 * delta),
          2,
        )
        expect(m.ids).toContain(2)
        expect(m.solids).toBe(1)
        expect(build(p, true, 2).ids).toContain(-100)
      }
})
it('retains translated cylinder ends for all principal axes with a single conical side', () => {
  const p = prism(),
    [base, f] = p.features
  Object.assign(base, { kind: 'circle', p: { ...defaults.circle, x: -9, y: 2, r: 21, h: 40, offset: -6 } })
  for (const plane of [0, 1, 2])
    for (const sign of [-1, 1]) {
      base.p.plane = f.p.plane = plane
      f.face!.sign = sign
      const m = build(p),
        t = 21 - 40 * tan(6)
      close(m.volume, (pi * 40 * (21 ** 2 + 21 * t + t ** 2)) / 3)
      const topo = topology(m)
      expect(topo.surfaces.size).toBe(2)
      expect(topo.surfaces.get([1, plane, sign].join('/'))!.offset).toBe(sign > 0 ? 34 : -6)
      expect(topo.surfaces.get([1, plane, -sign].join('/'))!.offset).toBe(sign > 0 ? -6 : 34)
      expect(new Set(topo.triangleFaces.filter((s) => s.owner === 2)).size).toBe(1)
    }
})
it('keeps counterbores, mirrored cuts and the raised boss attached when changing angle and height', () => {
  const p = sample(base)
  expect(unsupportedStep(p)).toBeUndefined()
  for (const [angle, h] of [
    [10, 34],
    [6, 42],
    [3, 38],
  ]) {
    p.features[0].p.h = h
    p.features[1].p.angle = angle
    const m = build(decode(encode(p)).part)
    expect(m.sketchOffsets![7]).toBe(h)
    expect(m.sketchOffsets![9]).toBe(h + 8)
    close(
      m.volume,
      block(120, 82, h, -h * tan(angle)) +
        pi * (23 ** 2 * 8 - 13 ** 2 * (h + 8) - 4 * (8 ** 2 * 5 + 4.5 ** 2 * (h - 5))),
    )
  }
  p.features[1].p.angle = 20
  expect(() => build(p)).toThrow(/安装沉孔/)
})
it('keeps a polar pattern through the drafted hub with an independent spotface', () => {
  const p = sample(hub)
  expect(unsupportedStep(p)).toBeUndefined()
  for (const angle of [20, 12, 2]) {
    p.features[1].p.angle = angle
    const r = 36 + 38 * tan(angle)
    const m = build(p)
    close(
      m.volume,
      pi * ((38 * (36 ** 2 + 36 * r + r * r)) / 3 - 6 * 4.5 ** 2 * 38 - 12 ** 2 * 30 - 18 ** 2 * 8),
    )
    expect(m.solids).toBe(1)
    expect(m.ids).toContain(5)
  }
})
it('handles an eccentric reversed sketch extrusion and rejects hollow profiles', () => {
  const p = prism(),
    [base, f] = p.features
  Object.assign(base, { kind: 'profileBoss', sketchId: 3, p: { h: 18 }, reverse: true })
  p.features.unshift({
    id: 3,
    kind: 'sketch',
    name: '草图',
    p: { plane: 1, offset: 8 },
    sketch: drawCurve(blankSketch(), 'rect', [
      [-16, -20],
      [24, 10],
    ]),
  })
  const m = build(p)
  expect(m.volume).toBeCloseTo(block(40, 30, 18, -18 * tan(6)), 1)
  expect(topology(m).surfaces.get('1/1/-1')!.offset).toBe(-10)
  p.features[0].sketch = drawCurve(blankSketch(), 'disk', [
    [10, 10],
    [26, 10],
  ])
  expect(build(p).drafts![2].circular).toBe(true)
  p.features[0].sketch = drawCurve(p.features[0].sketch, 'disk', [
    [10, 10],
    [12, 10],
  ])
  expect(() => build(p)).toThrow(/实心圆/)
})
it('preserves holes across draft suppression, deletion, reinsertion and save', () => {
  const p = sample(base)
  const f = p.features[1]
  expect(canCopy(f)).toBe(false)
  expect(dependencies(p.features).parents.get(2)).toEqual([1])
  expect(removeBranch(p, 1).features).toHaveLength(0)
  f.off = true
  const original = build(p)
  expect(original.ids).toContain(3)
  expect(original.volume).toBe(build(removeBranch(p, 2)).volume)
  f.off = false
  expect(build(decode(encode(p)).part).volume).toBeLessThan(original.volume)
})
it('rejects invalid angles, collapsed ends, broken references and modified stock', () => {
  const p = prism(),
    f = p.features[1]
  for (const angle of [0, -1, NaN, 90, 180]) {
    f.p.angle = angle
    expect(() => build(p)).toThrow(/拔模角度/)
  }
  f.p.angle = (Math.atan2(26, 30) * 180) / pi
  expect(() => build(p)).toThrow(/末端截面/)
  f.reverse = true
  expect(build(p).solids).toBe(1)
  p.features.splice(1, 0, { id: 3, name: '凸台', kind: 'box', p: { ...defaults.box } })
  expect(() => build(p)).toThrow(/单个实心/)
  p.features.splice(1, 1)
  delete f.face
  expect(() => build(p)).toThrow(/中性面/)
})
