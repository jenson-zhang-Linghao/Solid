import { it, beforeAll, expect } from 'vitest'
import { build, decode, encode, ready, dependencies, type Part } from './model'
import { planeFrame, projectPoint } from './frame'
import box from '../examples/recess-case.json'
import cap from '../examples/recess-cap.json'
import original from '../examples/post-case.json'

beforeAll(async () => {
  await ready
})
const load = (data: unknown) => decode(JSON.stringify(data)).part
const post = (p: Part) => p.features.find((f) => f.kind === 'mountPost')!
const meshRatio = (64 * Math.sin(Math.PI / 64)) / Math.PI
const plain = (p: Part) => {
  const q = structuredClone(p)
  post(q).p.form = 1
  return build(q)
}
it('rebuilds pre-recess projects unchanged and round-trips the selected profile', () => {
  const p = load(original)
  expect(post(p).p.form).toBeUndefined()
  expect(build(p).posts![15].shoulder).toBe(0)
  expect(build(p).volume).toBeCloseTo(plain(load(box)).volume, 5)
  for (const doc of [box, cap]) {
    const p = load(doc)
    expect(post(decode(encode(p)).part).p).toEqual(post(p).p)
  }
})
it('subtracts only the extra annulus on all four posts and retains total depth from the top', () => {
  const p = load(box),
    f = post(p)
  const extra = Math.PI * 4 * (5.5 ** 2 - 3 ** 2) * 5
  for (const depth of [17, 25]) {
    f.p.depth = depth
    const m = build(p),
      r = m.posts![15]
    expect(r.remaining).toBe(30 - depth)
    expect(r.wall).toBe(1.5)
    expect(r.shoulder).toBe(5)
    expect(r.net).toBeCloseTo(4 * Math.PI * (49 * 22 - 9 * depth) - extra)
    expect(plain(p).volume - m.volume).toBeCloseTo(extra * meshRatio, 3)
    expect(m.solids).toBe(1)
    expect(build(p, true, 15).ids).toContain(-100)
  }
})
it('retains the rib contact while changing the countersink diameter, shaft, and floor thickness', () => {
  const p = load(cap),
    f = post(p)
  for (const [d, b, bottom] of [
    [20, 12, 4],
    [22, 10, 6],
    [18, 8, 8],
  ]) {
    f.p.head = d
    f.p.bore = b
    p.features[1].p.bottom = bottom
    const m = build(p),
      r = m.posts![8],
      q = plain(p)
    const delta = (d - b) / 2
    const extra = Math.PI * delta ** 2 * (b / 2 + delta / 3)
    expect(r.length).toBe(18 + bottom)
    expect(r.wall).toBe((26 - d) / 2)
    expect(r.shoulder).toBe(delta)
    expect(q.volume - m.volume).toBeCloseTo(extra * meshRatio, 3)
    expect(r.remaining).toBe(0)
    expect(m.ribs![9]).toEqual(q.ribs![9])
    expect(m.solids).toBe(1)
  }
})
it('places the wide end of the countersink on the entry face for all six orientations', () => {
  const p = load(cap),
    f = post(p)
  p.features = [p.features[0], p.features[1], f]
  const [base, shell] = p.features
  Object.assign(base.p, { x: 8, y: -9, offset: -7 })
  Object.assign(f.p, { x: -3, y: 2 })
  for (const plane of [0, 1, 2])
    for (const sign of [-1, 1]) {
      base.p.plane = shell.p.plane = plane
      shell.face!.sign = sign
      f.through = sign === 1
      const m = build(p),
        basis = planeFrame(plane)
      const top = sign > 0 ? -7 + 4 + 18 : -7 + 28 - 4 - 18
      const atRadius = (radius: number, z: number) => {
        for (let i = 0; i < m.pos.length; i += 3) {
          const v: [number, number, number] = [m.pos[i], -m.pos[i + 2], m.pos[i + 1]]
          const [x, y] = projectPoint(basis, [m.pos[i], m.pos[i + 1], m.pos[i + 2]])
          const height = v.reduce((sum, a, j) => sum + a * basis.n[j], 0)
          if (Math.abs(height - z) < 1e-4 && Math.abs(Math.hypot(x - 5, y + 7) - radius) < 1e-4) return true
        }
        return false
      }
      expect(atRadius(10, top)).toBe(true)
      expect(atRadius(6, top - 4 * sign)).toBe(true)
      expect(atRadius(10, top - 4 * sign)).toBe(false)
      expect(m.solids).toBe(1)
    }
})
it('rejects oversized, missing or malformed recesses and requires a straight portion below the entry', () => {
  for (const [change, message] of [
    [{ form: 4 }, /孔型/],
    [{ head: 6 }, /孔径/],
    [{ head: 14 }, /柱外径/],
    [{ recess: 0 }, /沉孔深度/],
    [{ recess: 17 }, /总深度/],
    [{ form: 3, depth: 2.5 }, /总深度/],
  ] as const) {
    const p = load(box)
    Object.assign(post(p).p, change)
    expect(() => build(p)).toThrow(message)
  }
  const p = load(box)
  delete post(p).p.recess
  expect(() => encode(p)).toThrow(/参数不完整/)
})
it('restores the countersink and all linked ribs after the floor returns', () => {
  const p = load(cap)
  p.features[1].through = true
  expect(dependencies(p.features).disabled.has(9)).toBe(true)
  expect(build(p).posts).toEqual({})
  const q = decode(encode(p)).part
  q.features[1].through = false
  expect(build(q).posts![8].shoulder).toBe(4)
  expect(build(q).ribs![9].base).toBe(29)
})
