import { beforeAll, it, expect } from 'vitest'
import { framePoint, planeFrame, toView, projectPoint, throughRange } from './frame'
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
import { blankSketch, drawCurve } from './sketch'
import { projectReference } from './projection'
import { topology } from './topology'
import angled from '../examples/angled-mount.json'

beforeAll(async () => {
  await ready
})
const example = () => decode(JSON.stringify(angled)).part
const volume = (angle: number) => {
  const pi = Math.PI,
    half = 8 / Math.cos((angle * pi) / 180)
  const base = (96 * 56 - 49 * (4 - pi)) * 16 - 4 * pi * (12.25 * 11 + 36 * 5)
  return base + pi * (169 * (25 - half) + 256 * 6 - 42.25 * (31 + half))
}

it('keeps old plane conventions and arbitrary right-handed local frames', () => {
  expect(framePoint(planeFrame(1), [2, 3], 4)).toEqual([2, 3, 4])
  expect(framePoint(planeFrame(0), [2, 3], 4)).toEqual([2, -4, 3])
  expect(framePoint(planeFrame(2), [2, 3], 4)).toEqual([4, 2, 3])
  for (const plane of [0, 1, 2])
    for (const tilt of [0, -90, 33.5, 125, 180])
      for (const a of [-140, 0, 65, 270]) {
        const basis = planeFrame(plane, tilt, a)
        const { u, v, n } = basis
        for (const [x, y, z] of [
          [0, 1, 2],
          [1, 2, 0],
          [2, 0, 1],
        ])
          expect(u[y] * v[z] - v[y] * u[z]).toBeCloseTo(n[x], 10)
        const point = framePoint(basis, [16.2, -9], 7)
        const local = projectPoint(basis, toView(point))
        expect(local[0]).toBeCloseTo(16.2, 10)
        expect(local[1]).toBeCloseTo(-9, 10)
        expect(n.reduce((d, t, i) => d + t * point[i], 0)).toBeCloseTo(7, 10)
      }
})
it('projects the full bounding box along a signed non-axial normal', () => {
  const basis = planeFrame(1, 121, 201)
  const { start, depth } = throughRange(basis, [-3, -9, 18], [2, 20, 25])
  const corners = []
  for (const x of [-3, 2])
    for (const y of [-9, 20])
      for (const z of [18, 25]) corners.push(basis.n[0] * x + basis.n[1] * y + basis.n[2] * z)
  expect(start).toBeCloseTo(Math.min(...corners) - 1, 8)
  expect(start + depth).toBeCloseTo(Math.max(...corners) + 1, 8)
})
it('rebuilds an angled boss, collar and through hole when the support moves', () => {
  const p = example()
  for (const tilt of [25, -15, 0, 32]) {
    p.features[6].p.tilt = tilt
    const m = build(decode(encode(p)).part)
    expect(m.solids).toBe(1)
    expect(Math.abs(m.volume - volume(tilt)) / volume(tilt)).toBeLessThan(0.0005)
  }
  p.features[6].off = true
  expect([...dependencies(p.features).disabled]).toEqual([7, 8, 9, 10, 11])
  expect(removeBranch(p, 7).features.length).toBe(6)
  expect(build(p).volume).toBeCloseTo(build(removeBranch(p, 7)).volume)
})
it('uses signed relative offsets and reverse depth for a tilted profile and matches a primitive', () => {
  const p: Part = {
    ...newPart(),
    features: [
      { id: 1, name: '面', kind: 'plane', p: { plane: 2, offset: 12, tilt: -37, azimuth: 123 } },
      {
        id: 2,
        name: '草图',
        kind: 'sketch',
        planeId: 1,
        p: { plane: 0, offset: -2 },
        sketch: drawCurve(blankSketch(), 'rect', [
          [-10, -4],
          [10, 4],
        ]),
      },
      { id: 3, name: '凸台', kind: 'profileBoss', sketchId: 2, reverse: true, p: { h: 5 } },
    ],
  }
  const m = build(p)
  const other = build({
    ...p,
    features: [
      p.features[0],
      { id: 4, name: '方块', kind: 'box', planeId: 1, p: { ...defaults.box, w: 20, d: 8, h: 5, offset: -7 } },
    ],
  })
  expect(m.volume).toBeCloseTo(800, 5)
  m.bounds![3].flat().forEach((n, i) => expect(n).toBeCloseTo(other.bounds![4].flat()[i], 6))
  const basis = planeFrame(2, -37, 123)
  const edges = projectReference({ pos: m.pos, edges: topology(m).edges }, basis).edges
  expect(edges.filter((e) => e.type === 'line').length).toBe(4)
})
it('rejects incomplete angles, nonfinite values and unrelated orientation fields', () => {
  for (const fields of [
    { tilt: 21 },
    { azimuth: 0 },
    { tilt: NaN, azimuth: 2 },
    { tilt: 181, azimuth: 0 },
    { tilt: 2, azimuth: -361 },
  ]) {
    const p = example()
    p.features[6].p = Object.assign({ ...defaults.plane }, fields)
    expect(() => encode(p)).toThrow()
  }
  const p = example()
  p.features[0].p.tilt = 45
  expect(() => encode(p)).toThrow()
})
