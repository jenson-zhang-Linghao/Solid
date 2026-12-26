import { beforeAll, expect, it } from 'vitest'
import {
  build,
  ready,
  dependencies,
  newPart,
  encode,
  decode,
  removeBranch,
  type Part,
  type Feature,
} from './model'
import { blankSketch, drawCurve, contours } from './sketch'
import { projectReference, copyProjection } from './projection'
import { topology, surfaceKey } from './topology'
import driven from '../examples/driven-plate.json'

beforeAll(async () => {
  await ready
})
const plate = (): Part => ({
  ...newPart(),
  features: decode(JSON.stringify(driven)).part.features.slice(0, 2),
})
function hole(plane = 1, sign = 1): Feature {
  return {
    id: 5,
    name: '孔草图',
    kind: 'sketch',
    p: { plane, offset: 0 },
    face: { owner: 2, sign },
    sketch: drawCurve(blankSketch(), 'disk', [
      [0, plane === 1 ? 0 : 5],
      [3, plane === 1 ? 0 : 5],
    ]),
  }
}
const cut: Feature = {
  id: 6,
  name: '盲孔',
  kind: 'profileCut',
  p: { h: 3 },
  reverse: true,
  sketchId: 5,
  baseId: 2,
}
it('exposes 6 full faces, 12 edges and 8 corners without tessellation diagonals', () => {
  const t = topology(build(plate()))
  expect(t.surfaces.size).toBe(6)
  expect(t.edges).toHaveLength(12)
  expect(t.vertices.size).toBe(8)
  expect(t.surfaces.get('2/1/1')?.area).toBeCloseTo(3200)
  expect(
    t.surfaces
      .get('2/1/1')
      ?.edges.map((e) => e.length)
      .sort(),
  ).toEqual([40, 40, 80, 80])
})
it('resolves the same face after adding holes and groups circular rims', () => {
  const t = topology(build(decode(JSON.stringify(driven)).part))
  expect(t.surfaces.size).toBe(6)
  expect(t.surfaces.get('2/1/1')?.edges.length).toBe(6)
  expect(t.faces).toHaveLength(8)
  expect(t.vertices.size).toBe(8)
  expect(t.edges.filter((e) => e.segments.length > 1)).toHaveLength(4)
  expect(t.faces.find((f) => f.owner === 3)?.support).toBeUndefined()
})
it('tracks the blind bottom at a fixed depth through edits and JSON', () => {
  const p = plate()
  p.features.push(hole(), cut)
  for (const h of [10, 16, 17.0123]) {
    p.features[1].p.h = h
    const s = build(decode(encode(p)).part)
    expect(s.sketchOffsets?.[5]).toBeCloseTo(h, 6)
    const bottom = topology(s).faces.find((f) => f.owner === 6 && f.plane === 1)
    expect(bottom?.offset).toBeCloseTo(h - 3, 4)
    expect(s.volume).toBeCloseTo(3200 * h - 3 * 9 * Math.PI, 0)
  }
  expect(
    dependencies(p.features)
      .children(2)
      .map((f) => f.id),
  ).toEqual([5, 6])
  expect(removeBranch(p, 2).features).toHaveLength(1)
  p.features[1].off = true
  expect(build(p).volume).toBe(0)
})
it('supports all six outer sides with local offsets', () => {
  for (const plane of [0, 1, 2])
    for (const sign of [-1, 1]) {
      const p = plate(),
        sk = hole(plane, sign)
      sk.p.offset = sign
      p.features.push(sk, { ...cut, reverse: sign > 0 })
      const s = build(p)
      const base = plane === 1 ? (sign > 0 ? 10 : 0) : sign * (plane === 0 ? 20 : 40)
      expect(s.sketchOffsets?.[5]).toBe(base + sign)
      expect(s.volume).toBeCloseTo(32000 - 2 * 9 * Math.PI, 0)
    }
})
it('refuses ambiguous and missing surfaces but allows later cuts to split them', () => {
  const p = plate()
  const slot = { id: 3, name: '槽', kind: 'cut', p: { plane: 1, offset: 6, w: 4, d: 45, h: 10, x: 0, y: 0 } }
  p.features.push(slot)
  const t = topology(build(p))
  expect(t.surfaces.has(surfaceKey({ owner: 2, sign: 1 }, 1))).toBe(false)
  p.features.push(hole())
  expect(() => build(p)).toThrow(/分裂/)
  p.features.splice(2, 1)
  p.features.push(slot)
  expect(build(p).sketchOffsets?.[5]).toBe(10)
  p.features[2].face!.owner = 1
  expect(() => build(p)).toThrow(/支撑面/)
  p.features[2].face = { owner: 2, sign: 0 }
  expect(() => build(p)).toThrow(/无效/)
})

it('projects only visible-length straight sides and closed circular rims once on each plane', () => {
  const m = build(decode(JSON.stringify(driven)).part)
  const input = { pos: m.pos, edges: topology(m).edges }
  for (const plane of [0, 1, 2]) {
    const { edges } = projectReference(input, plane)
    expect(edges.filter((e) => e.type === 'line')).toHaveLength(4)
    expect(edges.filter((e) => e.type === 'circle')).toHaveLength(plane === 1 ? 2 : 0)
    const sketch = edges.reduce((s, e) => copyProjection(s, e, false), blankSketch())
    expect(contours(sketch).loops).toHaveLength(plane === 1 ? 3 : 1)
    for (const e of edges) expect(() => copyProjection(sketch, e, true)).toThrow(/已在草图/)
  }
})
