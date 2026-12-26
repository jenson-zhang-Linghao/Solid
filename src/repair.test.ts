import { beforeAll, it, expect } from 'vitest'
import { build, ready, decode, encode, dependencies, placement, type Part } from './model'
import { sourceOptions, rebindProjection, previewError } from './projection'
import { ProjectionFailure, parseForRebuild } from './project'
import { topology } from './topology'
import { degrees } from './sketch'
import completed from '../examples/locator-repaired.json'
import fixture from '../examples/locator-plate.json'
import plate from '../examples/linked-plate.json'
beforeAll(async () => {
  await ready
})
function prefix(p: Part) {
  const sketch = p.features[4]
  const mesh = build({ ...p, features: p.features.slice(0, 4) })
  const t = topology(mesh)
  const reference = { pos: mesh.pos, edges: t.edges, selectable: t.selectable, bounds: mesh.bounds }
  const { basis } = placement(sketch, p.features)
  return { basis, reference, options: sourceOptions(reference, basis), s: sketch.sketch! }
}
const example = () => decode(JSON.stringify(fixture)).part
it('identifies the failing sketch and repairs a notched rim without changing downstream curve IDs', () => {
  const p = example()
  expect(build(p).solids).toBe(1)
  p.features[3].p.x = -36
  expect(() => build(p)).toThrow(ProjectionFailure)
  try {
    build(p)
  } catch (e) {
    expect(previewError(9, e)).toMatchObject({ id: 9, repairId: 5 })
  }
  const { basis, reference, options, s } = prefix(p)
  expect(options.has('2/2/0')).toBe(false)
  const target = options.get('3/2/0')!
  expect(target.type).toBe('circle')
  const fixed = rebindProjection(s, basis, reference, new Map([[2, target.source]]))
  expect(fixed.points[1]).toEqual([23, 0])
  expect(fixed.curves[0]).toMatchObject({ id: 2, r: 12, construction: true })
  expect(fixed.curves[1]).toEqual(s.curves[1])
  expect(fixed.rules).toEqual(s.rules)
  expect(degrees(fixed)).toBe(0)
  expect(s.points[1]).toEqual([-23, 0])
  p.features[4].sketch = fixed
  expect(dependencies(p.features).parents.get(5)).toEqual([3])
  p.features[2].p.x = 26
  const m = build(decode(encode(p)).part)
  expect(m.resolvedSketches![5].points[1]).toEqual([26, 0])
  expect(m.solids).toBe(1)
})
it('preserves the last coordinates when detaching and rejects incompatible replacements', () => {
  const p = example()
  p.features[3].p.x = -36
  const { basis, reference, options, s } = prefix(p)
  expect(() => rebindProjection(s, basis, reference, new Map([[2, options.get('1/1/2')!.source]]))).toThrow(
    /类型/,
  )
  const fixed = rebindProjection(s, basis, reference, new Map([[2, null]]))
  expect(fixed.points).toEqual(s.points)
  expect(fixed.curves[0].sourceEdge).toBeUndefined()
  expect(degrees(fixed)).toBe(3)
  p.features[4].sketch = fixed
  expect(build(p).solids).toBe(1)
})
it('allows an explicit choice between coincident projected edges and refuses duplicates', () => {
  const p = decode(JSON.stringify(plate)).part
  const { s, reference, basis, options } = prefix(p)
  const [a, b] = s.curves
  expect(() => rebindProjection(s, basis, reference, new Map([[a.id, b.sourceEdge!]]))).toThrow(/重复/)
  const changes = new Map(
    s.curves.map((c) => {
      const ref = c.sourceEdge!
      const key = [ref.owner, ref.a === 2 ? -2 : ref.a, ref.b === 2 ? -2 : ref.b].join('/')
      return [c.id, options.get(key)!.source]
    }),
  )
  const fixed = rebindProjection(s, basis, reference, changes)
  expect(fixed.points).toEqual(s.points)
  expect(fixed.curves.every((c) => c.sourceEdge?.a === -2 || c.sourceEdge?.b === -2)).toBe(true)
  p.features[4].sketch = fixed
  expect(build(p).solids).toBe(1)
})

it('keeps strict validation on missing owners, permits repairing explicit imports and rejects forward links', () => {
  const p = example()
  p.features.splice(1, 1)
  const data = JSON.stringify(p)
  expect(() => decode(data)).toThrow(ProjectionFailure)
  const imported = parseForRebuild(data).part
  expect(() => build(imported)).toThrow(ProjectionFailure)
  const q = example()
  q.features[4].sketch!.curves[0].sourceEdge!.owner = 6
  expect(() => build(q)).toThrow(/后续特征/)
  expect(() => build(q)).not.toThrow(ProjectionFailure)
})

it('checks every reference before opening repair and reopens the repaired sample', () => {
  const p = example()
  const curves = p.features[4].sketch!.curves
  curves[0].sourceEdge!.owner = 37
  curves[1].sourceEdge = { owner: 3, a: 1, b: 2 }
  expect(() => build(p)).toThrow(/类型不符/)
  const repaired = decode(JSON.stringify(completed)).part
  expect(build(repaired).resolvedSketches![5].points[1]).toEqual([23, 0])
})
