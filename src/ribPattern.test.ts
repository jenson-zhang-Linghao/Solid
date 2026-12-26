import { beforeAll, it, expect } from 'vitest'
import { ready, build, encode, decode, dependencies, type Part } from './model'
import { ribMembers, ribPitch } from './rib'
import { topology } from './topology'
import tray from '../examples/pattern-tray.json'
import box from '../examples/pattern-case.json'
beforeAll(async () => {
  await ready
})
const load = (data: unknown) => decode(JSON.stringify(data)).part
const shellOnly = (p: Part) => build({ ...p, features: p.features.filter((f) => f.kind !== 'shellRib') })
it('divides the inside width into equal clear spaces, including the end spaces', () => {
  const p = load(tray)
  for (const w of [144, 174]) {
    p.features[0].p.w = w
    const mesh = build(p),
      shell = mesh.shells![3],
      f = p.features[4]
    const pitch = (w - 6 + 2) / 5
    expect(ribPitch(f, shell)).toBe(pitch)
    expect(ribMembers(f, shell).map((r) => r.p.offset)).toEqual([-1.5, -0.5, 0.5, 1.5].map((i) => i * pitch))
    expect(mesh.solids).toBe(1)
    expect(mesh.ribs![5].added).toBe(4 * (88 - 4) * 20 * 2)
    expect(mesh.volume - shellOnly(p).volume).toBeCloseTo(40 * (2 * (w - 6) + 4 * 84), 3)
    expect(topology(mesh).faces.filter((f) => f.owner === 3 && f.plane === 1 && f.sign === 1)).toHaveLength(
      15,
    )
  }
})
it('keeps skipped positions and accounts for intersections after editing the taper', () => {
  const p = load(box)
  for (const angle of [10, 15]) {
    p.features[1].p.angle = angle
    const m = build(p),
      f = p.features.at(-2)!
    expect(ribMembers(f, m.shells![3]).map((v) => v.p.offset)).toEqual([-52.5, -17.5, 0, 17.5, 52.5])
    const a = (angle * Math.PI) / 180,
      k = Math.tan(a),
      q = 3.5 / Math.cos(a) - 8 * k
    const volume = 5 * 3 * 19 * (74 - 2 * q + 19 * k) + 2.5 * 12 * (116 - 2 * q + 12 * k - 15)
    expect(m.volume - shellOnly(p).volume).toBeCloseTo(volume, 1)
    expect(build(p, true, 14).ids).toContain(-100)
  }
})
it('reports the exact position at a mirrored hole, post or inside fillet', () => {
  const p = load(box),
    a = p.features.at(-2)!.ribPattern!
  a.skip = [2]
  expect(() => build(p)).toThrow(/第 6 位.*沉孔镜像/)
  a.skip = [2, 6]
  a.step = 15
  expect(() => build(p)).toThrow(/第 1 位.*座柱/)
  const q = load(tray)
  q.features.at(-1)!.ribPattern = { mode: 'start', count: 3, step: 31, skip: [] }
  expect(() => build(q)).toThrow(/第 3 位.*内圆角/)
})
it('keeps first-position coordinates stable and permits skipping either end', () => {
  const p = load(tray),
    f = p.features[4]
  f.p.offset = -42
  f.ribPattern = { mode: 'start', count: 5, step: 21, skip: [1, 4, 5] }
  expect(ribMembers(f, build(p).shells![3]).map((i) => i.p.offset)).toEqual([-21, 0])
  f.ribPattern.step = 2
  expect(() => build(p)).toThrow(/第 3 位.*第 2 位/)
})
it('persists the pattern when the floor is disabled, then restores the original geometry', () => {
  const p = load(box),
    volume = build(p).volume
  p.features[2].through = true
  expect(dependencies(p.features).disabled.has(14)).toBe(true)
  expect(build(p).ribs).toEqual({})
  const restored = decode(encode(p)).part
  restored.features[2].through = false
  expect(build(restored).volume).toBeCloseTo(volume)
  expect(restored.features.at(-2)!.ribPattern?.skip).toEqual([2, 6])
})
it('rejects malformed saved patterns, even when suppressed', () => {
  const p = load(tray)
  const f = p.features.at(-1)!
  f.off = true
  const a = f.ribPattern!
  for (const change of [
    { count: 33 },
    { count: 1 },
    { count: 2.5 },
    { mode: 'x' },
    { skip: [1, 1] },
    { skip: [0] },
    { skip: [5] },
    { skip: [1, 2, 3, 4] },
    { mode: 'start', step: -1 },
    { mode: 'center', step: null },
    { step: 4 },
  ]) {
    f.ribPattern = { ...a, ...change } as typeof a
    expect(() => decode(JSON.stringify(p))).toThrow()
  }
  f.ribPattern = a
  p.features[0].ribPattern = a
  expect(() => build(p)).toThrow(/阵列/)
})

it('honors the 32-position limit on all six shell openings', () => {
  const p = load(tray)
  p.features.splice(1, 1)
  p.features.splice(2, 1)
  const [base, shell, rib] = p.features
  Object.assign(base.p, { x: 13, y: -5, offset: 8, w: 110, d: 100, h: 90 })
  rib.ribPattern!.count = 32
  rib.p.thickness = 1
  for (const plane of [0, 1, 2])
    for (const sign of [-1, 1]) {
      shell.p.plane = plane
      shell.face!.sign = sign
      const mesh = build(p)
      const report = mesh.shells![shell.id]
      const members = ribMembers(rib, report)
      expect(members.length).toBe(32)
      expect(members[0].p.offset).toBeCloseTo(-members[31].p.offset)
      expect(mesh.solids).toBe(1)
      expect(mesh.volume - shellOnly(p).volume).toBeCloseTo(report.length * 32 * 20, 2)
    }
})
