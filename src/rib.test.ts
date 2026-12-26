import { beforeAll, it, expect } from 'vitest'
import {
  ready,
  build,
  decode,
  encode,
  dependencies,
  removeBranch,
  defaults,
  newPart,
  canCopy,
  type Part,
} from './model'
import { unsupportedStep } from './step'
import { topology } from './topology'
import tray from '../examples/ribbed-tray.json'
import box from '../examples/ribbed-case.json'
import sleeve from '../examples/conical-sleeve.json'
beforeAll(async () => {
  await ready
})
const sample = (data: unknown) => decode(JSON.stringify(data)).part
const noRibs = (p: Part) => ({ ...p, features: p.features.filter((f) => f.kind !== 'shellRib') })
it('counts each intersection just once in a rounded tray', () => {
  const p = sample(tray)
  expect(unsupportedStep(p)).toBeUndefined()
  const m = build(p)
  expect(m.solids).toBe(1)
  expect(m.volume - build(noRibs(p)).volume).toBeCloseTo((138 + 2 * 88 - 6) * 20 * 3, 4)
  expect(m.ribs![5].added).toBe((88 - 3) * 20 * 3)
  expect(topology(m).faces.filter((f) => f.owner === 3 && f.plane === 1 && f.sign === 1)).toHaveLength(6)
  expect(m.ids).toContain(6)
  expect(build(p, true, 5).ids).toContain(-100)
})
it('tracks the inner taper and clips both rib ends as dimensions change', () => {
  const p = sample(box)
  for (const [angle, wall, bottom] of [
    [10, 3.5, 8],
    [15, 4, 11],
    [5, 3, 6],
  ]) {
    p.features[1].p.angle = angle
    Object.assign(p.features[2].p, { wall, bottom })
    const m = build(decode(encode(p)).part)
    const a = (angle * Math.PI) / 180,
      k = Math.tan(a),
      inset = wall / Math.cos(a) - k * bottom
    const length = 74 - 2 * inset,
      width = 116 - 2 * inset
    expect(m.ribs![14].base).toBeCloseTo(length)
    expect(m.ribs![14].top).toBeCloseTo(length + 38 * k)
    expect(m.ribs![16].clearance).toBeCloseTo(40 - bottom - 12)
    const delta = 2 * 3 * 19 * (length + 19 * k) + 2.5 * 12 * (width + 12 * k - 6)
    expect(m.volume - build(noRibs(p)).volume).toBeCloseTo(delta, 1)
    expect(m.solids).toBe(1)
  }
})
it('detects interference with floor holes, mirrored holes, posts and adjacent ribs', () => {
  const p = sample(box),
    f = p.features.at(-1)!
  for (const x of [-30, 30]) {
    Object.assign(f.p, { axis: 1, offset: x })
    expect(() => build(p)).toThrow(/孔或切口/)
  }
  f.p.offset = 44
  expect(() => build(p)).toThrow(/干涉/)
  f.p.offset = -14
  expect(() => build(p)).toThrow(/左纵筋/)
  f.p.offset = 57
  expect(() => build(p)).toThrow(/偏移/)
  f.p.h = 34
  expect(() => build(p)).toThrow(/筋高/)
})
it('identifies the mirrored counterbore at tangency and allows clearance', () => {
  const p = sample(box),
    f = p.features.at(-1)!
  Object.assign(f.p, { axis: 1, offset: 19.74 })
  expect(build(p).ribEdges!.some((e) => e.owner === 13)).toBe(true)
  f.p.offset = 19.75
  expect(() => build(p)).toThrow(/沉孔镜像/)
})
it('suppresses and restores the entire rib set with the shell floor', () => {
  const p = sample(tray)
  expect(canCopy(p.features[3])).toBe(false)
  p.features[2].through = true
  expect([...dependencies(p.features).disabled]).toEqual([4, 5, 6])
  expect(build(p).ribs).toEqual({})
  const q = decode(encode(p)).part
  q.features[2].through = false
  q.features[4].off = true
  expect(Object.keys(build(q).ribs!)).toEqual(['4', '6'])
  expect(removeBranch(q, 3).features.length).toBe(2)
})
it('works from all six ends of a translated rectangular prism after the floor splits', () => {
  const p: Part = {
    ...newPart(),
    features: [
      {
        id: 1,
        kind: 'box',
        name: '毛坯',
        p: { ...defaults.box, w: 92, d: 70, h: 44, x: 12, y: -6, offset: -9 },
      },
      { id: 2, kind: 'draft', name: '拔模', face: { owner: 1, sign: -1 }, p: { plane: 1, angle: 4 } },
      {
        id: 3,
        kind: 'shell',
        name: '抽壳',
        face: { owner: 1, sign: 1 },
        p: { plane: 1, wall: 2.5, bottom: 6 },
      },
      { id: 4, kind: 'shellRib', name: '筋1', baseId: 3, p: { ...defaults.shellRib, offset: 3 } },
      {
        id: 5,
        kind: 'shellRib',
        name: '筋2',
        baseId: 3,
        p: { ...defaults.shellRib, axis: 1, h: 8, offset: -2 },
      },
    ],
  }
  for (const plane of [0, 1, 2])
    for (const sign of [-1, 1])
      for (const reverse of [true, false]) {
        p.features[1].p.plane = p.features[2].p.plane = plane
        p.features[1].reverse = reverse
        p.features[2].face!.sign = sign
        const m = build(p)
        expect(m.solids).toBe(1)
        expect(m.ids).toContain(4)
        expect(m.ids).toContain(5)
        expect(m.volume - build(noRibs(p)).volume).toBeCloseTo(m.ribs![4].added + m.ribs![5].added, 1)
      }
})
it('limits travel only on the side of an individual corner round', () => {
  const p = sample(tray)
  p.features[1].kind = 'edgeRound'
  p.features[1].edges = [{ owner: 1, a: -1, b: 3 }]
  const f = p.features[3]
  p.features.length = 4
  for (const [axis, offset] of [
    [0, 40],
    [1, 65],
  ]) {
    Object.assign(f.p, { axis, offset })
    const m = build(p)
    expect(m.ribs![4].minOffset + m.ribs![4].maxOffset).toBe(7)
    f.p.offset = -offset
    expect(() => build(p)).toThrow(/内圆角/)
  }
})
it('shows obstacles before the first rib and permits ribs flush with the opening', () => {
  const p = noRibs(sample(box))
  expect(build(p).ribEdges!.some((e) => e.owner === 13)).toBe(true)
  const q = sample(tray)
  q.features[3].p.h = 28
  const m = build(q)
  expect(m.solids).toBe(1)
  expect(m.ribs![4].clearance).toBe(0)
  expect(m.volume - build(noRibs(q)).volume).toBeCloseTo(138 * 28 * 3 + 2 * 85 * 20 * 3, 4)
})
it('rejects malformed references, dimensions, round shells and fillet overlap', () => {
  const p = sample(tray),
    f = p.features[3]
  for (const [k, v] of [
    ['axis', 2],
    ['thickness', 0],
    ['h', -1],
    ['offset', NaN],
  ] as const) {
    const q = structuredClone(p)
    q.features[3].p[k] = v
    expect(() => build(q)).toThrow()
  }
  f.baseId = 1
  expect(() => build(p)).toThrow(/抽壳/)
  f.baseId = 3
  f.p.offset = 36
  expect(() => build(p)).toThrow(/内圆角/)
  const q = sample(sleeve)
  q.features[2].through = false
  q.features.push(f)
  expect(() => build(q)).toThrow(/矩形/)
})
