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
  type Part,
} from './model'
import { topology } from './topology'
import { unsupportedStep } from './step'
import sleeve from '../examples/rect-sleeve.json'
import tube from '../examples/flanged-tube.json'
import junction from '../examples/junction-box.json'
import cap from '../examples/cylinder-cap.json'
beforeAll(async () => {
  await ready
})
const sample = (d: unknown) => decode(JSON.stringify(d)).part
const pi = Math.PI
const close = (a: number, b: number) => expect(Math.abs(a / b - 1)).toBeLessThan(0.001)
const area = (w: number, d: number, r: number) => w * d - (4 - pi) * r * r
const housing = (wall: number, bottom: number, posts = true) => {
  const stock = area(132, 86, 10) * 38
  const cavity = area(132 - 2 * wall, 86 - 2 * wall, 10 - wall) * (38 - bottom)
  const holes = 7 * wall * pi * 3.5 ** 2
  const pillars = 4 * 11 * pi * (36 - 2.4 ** 2)
  const bores = 2 * pi * (36 * (bottom - 4) + 81 * 4)
  return stock - cavity - holes + (bottom ? (posts ? pillars : 0) - bores : 0)
}
it('opens both ends of a filleted rectangular sleeve and cuts through both walls at each mounting hole', () => {
  const p = sample(sleeve)
  expect(unsupportedStep(p)).toBeUndefined()
  for (const t of [4, 6]) {
    p.features[2].p.wall = t
    const m = build(p)
    expect(m.solids).toEqual(1)
    expect(m.bounds![3]).toBeUndefined()
    const a = area(88 - 2 * t, 54 - 2 * t, 9 - t)
    expect(m.shells![3]).toMatchObject({
      bottom: 0,
      width: 88 - 2 * t,
      length: 54 - 2 * t,
      depth: 118,
      radii: [9 - t, 9 - t, 9 - t, 9 - t],
    })
    close(m.volume, 118 * (area(88, 54, 9) - a) - 8 * pi * 4.5 ** 2 * t)
    const faces = topology(m).surfaces
    for (const sign of [-1, 1]) expect(faces.get('1/0/' + sign)?.area).toBeCloseTo(area(88, 54, 9) - a, 0)
  }
})
it('keeps the flange and its bolt pattern when changing the through bore', () => {
  const p = sample(tube)
  for (const t of [4, 6]) {
    p.features[1].p.wall = t
    const m = build(p)
    expect(m.shells![2].width).toBeCloseTo(64 - 2 * t)
    expect(m.solids).toEqual(1)
    close(m.volume, pi * ((32 ** 2 - (32 - t) ** 2) * 94 + (50 ** 2 - 32 ** 2 - 6 * 4 ** 2) * 9))
  }
})
it('preserves independent floor positions when wall changes and moves every floor reference when bottom changes', () => {
  const p = sample(junction)
  const f = p.features[2]
  for (const [t, b] of [
    [3.5, 9],
    [4.5, 9],
    [4.5, 12],
  ]) {
    Object.assign(f.p, { wall: t, bottom: b })
    const m = build(p)
    expect(m.sketchOffsets![4]).toBe(b)
    expect(m.sketchOffsets![12]).toBe(b)
    expect(m.shells![3].depth).toBe(38 - b)
    close(m.volume, housing(t, b))
  }
  f.p.bottom = 4
  expect(() => build(p)).toThrow(/内底沉孔.*可用深度 4 mm/)
})
it('tracks a projected flange seat on a resized tube without sealing a thin bore', () => {
  const p = sample(tube)
  p.features[0].p.r = 34
  p.features[1].p.wall = 1.5
  const m = build(p)
  expect(m.resolvedSketches![3].curves[1].r).toBe(34)
  expect(m.solids).toBe(1)
  close(m.volume, pi * ((34 ** 2 - 32.5 ** 2) * 94 + (50 ** 2 - 34 ** 2 - 6 * 4 ** 2) * 9))
})
it('deactivates only floor-related dependencies and restores them after a JSON round trip', () => {
  const p = sample(junction)
  p.features[2].through = true
  const graph = dependencies(p.features)
  expect([...graph.disabled]).toEqual([12, 13, 4, 5, 6, 7, 8])
  expect(graph.blocked.get(12)).toContain('双端开口')
  const m = build(p)
  expect(m.bounds?.[3]).toBeUndefined()
  expect(m.ids).toContain(11)
  close(m.volume, housing(3.5, 0))
  const saved = decode(encode(p)).part
  expect(build(saved).volume).toBe(m.volume)
  expect(removeBranch(saved, 3).features.map((f) => f.id)).toEqual([1, 2, 9, 10, 11])
  saved.features[2].through = false
  expect(saved.features[2].p.bottom).toBe(9)
  expect(dependencies(saved.features).disabled.size).toBe(0)
  close(build(saved).volume, housing(3.5, 9))
})
it('leaves explicit suppression intact and supports v0.15 linked wall data', () => {
  const p = sample(cap)
  const shell = p.features[1]
  expect(shell.p.bottom).toBeUndefined()
  shell.p.wall = 5
  p.features[2].off = true
  expect(build(p).shells![2].bottom).toBe(5)
  const before = build(p).volume
  shell.through = true
  expect([...dependencies(p.features).disabled]).toEqual([3, 4, 5, 6])
  close(build(p).volume, pi * (46 ** 2 - 41 ** 2) * 28)
  shell.through = false
  expect([...dependencies(p.features).disabled]).toEqual([3, 4])
  expect(build(p).volume).toBeCloseTo(before)
})
function prism(): Part {
  return {
    ...newPart(),
    features: [
      {
        id: 1,
        name: '矩形',
        kind: 'box',
        p: { ...defaults.box, w: 80, d: 52, h: 30, x: 15, y: -12, offset: 7 },
      },
      {
        id: 2,
        name: '抽壳',
        kind: 'shell',
        p: { plane: 1, wall: 3, bottom: 7 },
        face: { owner: 1, sign: 1 },
      },
    ],
  }
}
it('computes independent floors and both open ends in each of six translated directions', () => {
  const p = prism()
  const shell = p.features[1]
  const lo = [-14, 7, -25],
    hi = [38, 37, 55]
  for (const plane of [0, 1, 2])
    for (const sign of [-1, 1])
      for (const through of [true, false]) {
        shell.p.plane = plane
        shell.face!.sign = sign
        shell.through = through
        const m = build(p)
        const floor = topology(m).surfaces.get([2, plane, sign].join('/'))
        if (through) expect(floor).toBeUndefined()
        else expect(floor?.offset).toBe(sign > 0 ? lo[plane] + 7 : hi[plane] - 7)
        const inside = [52, 30, 80].reduce((v, d, i) => v * (d - (i === plane ? (through ? 0 : 7) : 6)), 1)
        expect(m.volume).toBeCloseTo(80 * 52 * 30 - inside, 5)
        expect(m.shells![2].removed).toBe(inside)
        const cut = build(p, true, 2)
        expect(cut.volume).toBe(m.volume)
        expect(cut.ids).toContain(-100)
      }
})
it('separates side clearance from floor depth and rejects invalid persisted inputs', () => {
  const p = prism(),
    f = p.features[1]
  p.features[0].p.h = 5
  f.p.wall = 8
  expect(() => build(p)).toThrow(/底厚/)
  f.through = true
  expect(build(p).shells![2].depth).toBe(5)
  f.through = false
  f.p.bottom = 2
  expect(build(p).shells![2].depth).toBe(3)
  f.p.wall = 26
  expect(() => build(p)).toThrow(/壁厚/)
  f.p.wall = 4
  for (const b of [0, -1, 5, NaN, 1001]) {
    f.p.bottom = b
    expect(() => build(p)).toThrow()
  }
  f.p.bottom = 2
  expect(() => decode(JSON.stringify({ ...p, features: [p.features[0], { ...f, through: 1 }] }))).toThrow()
  delete f.p.bottom
  f.p.wall = 5
  expect(() => build(p)).toThrow(/壁厚/)
})
