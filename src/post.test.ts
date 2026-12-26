import { it, expect, beforeAll } from 'vitest'
import { ready, build, encode, decode, dependencies, removeBranch, canCopy, type Part } from './model'
import { postCenters } from './post'
import { unsupportedStep } from './step'
import cap from '../examples/post-cap.json'
import box from '../examples/post-case.json'
import tray from '../examples/ribbed-tray.json'
beforeAll(async () => {
  await ready
})
const load = (data: unknown) => decode(JSON.stringify(data)).part
const bare = (p: Part) => build({ ...p, features: p.features.filter((f) => f.kind !== 'mountPost') })
const polygonArea = 64 * Math.sin(Math.PI / 64)
it('creates a shared four-corner feature and keeps offsets from the tapered floor', () => {
  const p = load(box),
    post = p.features.at(-1)!
  expect(unsupportedStep(p)).toBeUndefined()
  for (const [w, b] of [
    [116, 8],
    [130, 9],
    [110, 6],
  ]) {
    p.features[0].p.w = w
    p.features[2].p.bottom = b
    const m = build(p),
      report = m.posts![15]
    const a = Math.PI / 18
    const inset = 3.5 / Math.cos(a) - b * Math.tan(a)
    const centers = postCenters(post.p, m.shells![3])
    expect(centers[0][0]).toBeCloseTo(w / 2 - inset - 11.5)
    expect(centers[0][1]).toBeCloseTo(37 - inset - 11.5)
    expect(report.gap).toBeCloseTo(4.5)
    expect(report.wall).toBe(4)
    expect(report.remaining).toBe(22 + b - 17)
    expect(report.net).toBeCloseTo(4 * Math.PI * (49 * 22 - 9 * 17))
    expect(m.volume - bare(p).volume).toBeCloseTo((report.net * polygonArea) / Math.PI, 2)
    expect(m.solids).toBe(1)
    expect(m.ids).toContain(15)
    expect(build(p, true, 15).ids).toContain(-100)
  }
})
it('measures blind depth from the top and cuts all the way through variable floor thickness', () => {
  const p = load(cap),
    post = p.features.at(-1)!
  for (const bottom of [4, 7]) {
    p.features[1].p.bottom = bottom
    for (const through of [true, false]) {
      post.through = through
      post.p.depth = 20
      const m = build(p),
        r = m.posts![8]
      expect(r.length).toBe(through ? 18 + bottom : 20)
      expect(r.remaining).toBe(through ? 0 : bottom - 2)
      expect(m.volume - bare(p).volume).toBeCloseTo(polygonArea * (169 * 18 - 36 * r.length), 2)
    }
  }
})
it('detects a post over a drilled hole, a rib, a second post and a side wall', () => {
  const p = load(box),
    post = p.features.at(-1)!
  Object.assign(post.p, { layout: 1, x: 30, y: 0 })
  expect(() => build(p)).toThrow(/沉孔镜像/)
  post.p.x = -14
  expect(() => build(p)).toThrow(/内底沉孔/)
  post.p.y = 15
  expect(() => build(p)).toThrow(/内底隔筋/)
  post.p.x = 54
  expect(() => build(p)).toThrow(/内壁/)
  post.p.x = 0
  p.features.push({ ...post, id: 16, name: '第二根' })
  expect(() => build(p)).toThrow(/第二根.*四角安装柱/)
  const q = load(cap)
  q.features.at(-1)!.p.diameter = 36
  expect(() => build(q)).toThrow(/径向加强筋/)
})
it('checks rounded corners at the foot and inward taper at the top', () => {
  const p = load(tray)
  const post = load(box).features.at(-1)!
  p.features = [...p.features.slice(0, 3), post]
  Object.assign(post.p, { diameter: 6, bore: 3, x: 3.5, y: 3.5 })
  expect(() => build(p)).toThrow(/内圆角/)
  post.p.x = post.p.y = 6
  expect(build(p).posts![15].gap).toBeCloseTo(4 - Math.SQRT2)
  const q = load(box)
  q.features = q.features.filter((f) => [1, 2, 3, 15].includes(f.id))
  q.features[1].reverse = false
  const dims = q.features.at(-1)!.p
  dims.x = dims.y = 9
  expect(() => build(q)).toThrow(/内壁/)
  dims.x = dims.y = 13
  expect(build(q).posts![15].gap).toBeCloseTo(6 - 22 * Math.tan(Math.PI / 18))
})
it('handles a post on a segmented bottom, and a subsequent rib in the same cell', () => {
  const p = load(tray),
    post = load(box).features.at(-1)!
  Object.assign(post.p, { layout: 1, x: 46, y: 22, h: 18 })
  p.features.push(post)
  expect(build(p).solids).toBe(1)
  const rib = structuredClone(p.features[3])
  rib.id = 16
  rib.p.offset = 10
  p.features.push(rib)
  expect(build(p).solids).toBe(1)
  rib.p.offset = 22
  expect(() => build(p)).toThrow(/四角安装柱/)
})
it('works on translated stock and all six openings', () => {
  const p = load(box)
  p.features = p.features.filter((f) => [1, 3, 15].includes(f.id))
  Object.assign(p.features[0].p, { x: 13, y: -8, offset: 11, h: 62 })
  const post = p.features.at(-1)!
  Object.assign(post.p, { layout: 1, x: 7, y: -4 })
  for (const plane of [0, 1, 2])
    for (const sign of [-1, 1])
      for (const through of [true, false]) {
        p.features[1].p.plane = plane
        p.features[1].face!.sign = sign
        post.through = through
        const m = build(p)
        expect(m.solids).toBe(1)
        expect(m.volume - bare(p).volume).toBeCloseTo(polygonArea * (49 * 22 - 9 * (through ? 30 : 17)), 2)
      }
})
it('saves depth during suppression and restores the entire group', () => {
  const p = load(box)
  expect(canCopy(p.features.at(-1)!)).toBe(false)
  p.features[2].through = true
  expect(dependencies(p.features).disabled.has(15)).toBe(true)
  expect(build(p).posts).toEqual({})
  const q = decode(encode(p)).part
  q.features[2].through = false
  expect(build(q).posts![15].length).toBe(17)
  expect(removeBranch(q, 3).features).toHaveLength(2)
})
it('rejects malformed dimensions, mismatched layouts and a missing floor', () => {
  const p = load(box)
  for (const [k, v] of [
    ['diameter', 6],
    ['bore', 0],
    ['h', 33],
    ['depth', 30],
    ['x', 53],
    ['layout', 2],
    ['y', -1],
  ] as const) {
    const q = structuredClone(p)
    q.features.at(-1)!.p[k] = v
    expect(() => build(q)).toThrow()
  }
  p.features.at(-1)!.baseId = 1
  expect(() => build(p)).toThrow(/所属抽壳/)
  const q = load(cap)
  q.features.at(-1)!.p.layout = 4
  expect(() => build(q)).toThrow(/矩形/)
})
