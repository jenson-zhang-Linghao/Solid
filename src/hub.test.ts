import { beforeAll, expect, it } from 'vitest'
import { build, decode, encode, ready, dependencies, removeBranch, type Part } from './model'
import { unsupportedStep } from './step'
import cap from '../examples/hub-cap.json'
import dish from '../examples/hub-dish.json'

beforeAll(async () => {
  await ready
})
const load = (data: unknown = cap) => decode(JSON.stringify(data)).part
const base = (p: Part) => build({ ...p, features: p.features.slice(0, -1) })
// Midpoint quadrature across the 3 mm web, independent of the arc primitive.
function volume(r: number, inner: number, h: number, k = 0) {
  let area = 0
  const n = 180
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) {
      const y = 3 * ((j + 0.5) / n - 0.5)
      const outer = r + (k * h * (i + 0.5)) / n
      area += Math.sqrt(outer ** 2 - y * y) - Math.sqrt(inner ** 2 - y * y)
    }
  return (area * 3 * h) / (n * n)
}
it('joins the full post arc, leaves both bore types empty, and follows diameter edits', () => {
  const p = load(),
    post = p.features.at(-2)!,
    rib = p.features.at(-1)!
  expect(unsupportedStep(p)).toBeUndefined()
  for (const diameter of [20, 26, 34])
    for (const through of [true, false]) {
      post.through = through
      post.p.diameter = diameter
      const m = build(p),
        r = m.ribs![rib.id]
      expect(r.base).toBe(42 - diameter / 2)
      expect(r.top).toBe(r.base)
      expect(r.added).toBeCloseTo(6 * volume(42, diameter / 2, 14), 3)
      expect(m.solids).toBe(1)
      expect((m.volume - base(p).volume) / r.added).toBeCloseTo(1, 3)
      expect(rib.p.inner).toBe(17)
    }
  expect(build(p, true, rib.id).ids).toContain(-100)
})
it('clips sector ends to both the cone and the post and keeps the skipped hole', () => {
  const p = load(dish),
    rib = p.features.at(-1)!
  for (const angle of [6, 10, 15]) {
    p.features[1].p.angle = angle
    const m = build(p),
      r = m.ribs![rib.id]
    const a = (angle * Math.PI) / 180,
      k = Math.tan(a),
      radius = 50 + 6 * k - 4 / Math.cos(a)
    expect(r.base).toBeCloseTo(radius - 12)
    expect(r.top).toBeCloseTo(radius + 18 * k - 12)
    expect(r.added).toBeCloseTo(8 * volume(radius, 12, 18, k), 3)
    expect(m.solids).toBe(1)
    expect((m.volume - base(p).volume) / r.added).toBeCloseTo(1, 3)
  }
  rib.arcPattern!.skip = []
  expect(() => build(p)).toThrow(/第 5 位.*偏心安装孔/)
})
it('supports a single full-height rib on translated caps with all six opening directions', () => {
  const p = load(),
    [stock, shell, , , post, rib] = p.features
  p.features = [stock, shell, post, rib]
  Object.assign(stock.p, { x: 12, y: -8, offset: -5 })
  rib.arcPattern = undefined
  rib.p.h = post.p.h
  for (const plane of [0, 1, 2])
    for (const sign of [-1, 1]) {
      shell.face!.sign = sign
      stock.p.plane = shell.p.plane = plane
      const m = build(p)
      expect(m.solids).toBe(1)
      expect(m.ribs![rib.id].added).toBeCloseTo(volume(42, 13, 18), 3)
      expect(build(p, true, rib.id).ids).toContain(-100)
    }
})
it('retains the manual radius when detached and keeps checking unlinked posts', () => {
  const p = load(),
    rib = p.features.at(-1)!
  delete rib.postId
  expect(build(p).ribs![9].base).toBe(25)
  rib.p.inner = 13
  expect(() => build(p)).toThrow(/中心安装柱/)
  rib.postId = 8
  expect(build(p).ribs![9].base).toBe(29)
})
it('propagates suppression, restoration, and deletion through the reference', () => {
  const p = load()
  expect(
    dependencies(p.features)
      .children(8)
      .map((f) => f.id),
  ).toEqual([9])
  p.features.at(-2)!.off = true
  expect(build(p).ribs).toEqual({})
  const q = decode(encode(p)).part
  expect(dependencies(q.features).disabled.has(9)).toBe(true)
  q.features.at(-2)!.off = false
  expect(build(q).ribs![9].base).toBe(29)
  expect(removeBranch(q, 8).features.map((f) => f.id)).toEqual([1, 2, 3, 4])
  q.features[1].through = true
  expect(build(q).ribs).toEqual({})
})
it('rejects unrelated, forward and malformed references', () => {
  const p = load(),
    post = p.features.at(-2)!,
    rib = p.features.at(-1)!
  for (const id of [2, 7, 9, 30]) {
    rib.postId = id
    expect(() => build(p)).toThrow(/关联安装柱/)
  }
  rib.postId = post.id
  expect(() => dependencies([...p.features.slice(0, -2), rib, post])).toThrow(/后续特征/)
  expect(() => dependencies([...p.features.slice(0, -1), { ...rib, kind: 'shellRib' }])).toThrow(
    /不支持安装柱/,
  )
  expect(() => dependencies([...p.features.slice(0, -1), { ...rib, baseId: 10 }])).toThrow(/关联安装柱/)
})
it('rejects eccentric posts, short posts, oversized thickness, and intersecting webs at the root', () => {
  const p = load(),
    post = p.features.at(-2)!,
    rib = p.features.at(-1)!
  post.p.x = 1
  expect(() => build(p)).toThrow(/居中/)
  post.p.x = 0
  post.p.h = 13
  expect(() => build(p)).toThrow(/柱高/)
  post.p.h = 18
  rib.p.thickness = 26
  expect(() => build(p)).toThrow(/外径/)
  rib.p.thickness = 3
  rib.arcPattern = { angle: 13.2, count: 2, skip: [] }
  expect(() => build(p)).toThrow(/重叠/)
  rib.arcPattern.angle = 14
  expect(build(p).solids).toBe(1)
})
