import { beforeAll, expect, it } from 'vitest'
import { ready, build, sample, defaults, type Part } from './model'

beforeAll(async () => {
  await ready
})
function block(): Part {
  return {
    schemaVersion: 2,
    unit: 'mm',
    name: '零件',
    material: 0,
    features: [{ id: 1, kind: 'box', name: '凸台', p: { ...defaults.box } }],
  }
}
it('rebuilds the connected example and maps triangles to features', () => {
  const m = build(sample)
  expect(m.solids).toBe(1)
  expect(m.volume).toBeGreaterThan(0)
  expect(m.index.length).toEqual(m.ids.length * 3)
  expect([...new Set(m.ids)].sort()).toEqual([1, 3, 4, 5, 6, 7])
})
it('cuts a through bore and restores the original volume on suppression', () => {
  const p = block()
  const v = 42 * 28 * 30
  expect(build(p).volume).toBeCloseTo(v)
  p.features.push({ id: 2, name: '孔', kind: 'cut', p: { ...defaults.cut, r: 5 } })
  expect(Math.abs(build(p).volume - (v - 30 * Math.PI * 25))).toBeLessThan(1)
  p.features[1].off = true
  expect(build(p).volume).toBeCloseTo(v)
})
it('preserves dimensions for sketches on all principal planes', () => {
  const p = block()
  for (const plane of [0, 1, 2]) {
    p.features[0].p.plane = plane
    expect(build(p).volume).toBeCloseTo(42 * 28 * 30)
  }
})
it('trims only the display mesh in section view', () => {
  const normal = build(sample),
    cut = build(sample, true)
  expect(cut.ids.includes(-100)).toBe(true)
  expect(cut.volume).toBe(normal.volume)
  expect(cut.area).toBe(normal.area)
})
it('keeps patterns and undo reproducible', () => {
  const p = block()
  p.features.push({ id: 2, kind: 'linear', sourceId: 1, name: '阵列', p: { ...defaults.linear, step: 50 } })
  const m = build(p)
  expect(m.solids).toEqual(3)
  expect(m.volume).toBeCloseTo(3 * 42 * 28 * 30)
  p.features.pop()
  expect(build(p).solids).toEqual(1)
})

it('A: suppression must never turn a hole pattern into a second plate', () => {
  const p = block()
  p.features[0].p = { ...defaults.box, w: 80, d: 40, h: 10 }
  p.features.push(
    { id: 2, name: '通孔', kind: 'cut', p: { ...defaults.cut, x: -20, r: 4 } },
    { id: 3, name: '阵列', kind: 'linear', sourceId: 2, p: { axis: 0, step: 40, count: 2 } },
  )
  const volume = build(p).volume
  expect(volume).toBeCloseTo(30995.094, 2)
  p.features[1].off = true
  expect(build(p).volume).toBeCloseTo(32000)
  p.features[1].off = false
  expect(build(p).volume).toBeCloseTo(volume)
  p.features.splice(1, 1)
  expect(() => build(p)).toThrow(/阵列/)
})
it('B: plane movement changes linked features along each principal normal', () => {
  for (const [plane, axis] of [
    [1, 1],
    [0, 2],
    [2, 0],
  ]) {
    const p = block()
    p.features[0] = { ...p.features[0], id: 2, planeId: 1, p: { ...defaults.box, plane, offset: 0, h: 10 } }
    p.features.unshift({ id: 1, name: '基准面', kind: 'plane', p: { plane, offset: 20 } })
    for (const offset of [20, 35]) {
      p.features[0].p.offset = offset
      const coords = build(p).pos.filter((_, i) => i % 3 === axis)
      expect([Math.min(...coords), Math.max(...coords)]).toEqual([offset, offset + 10])
    }
  }
})
it('C: records mesh error against the analytical cylinder', () => {
  const p = block()
  p.features = [{ id: 1, name: '圆柱', kind: 'circle', p: { ...defaults.circle, r: 20, h: 10 } }]
  expect(Math.abs(build(p).volume / (4000 * Math.PI) - 1)).toBeLessThan(0.00041)
})
