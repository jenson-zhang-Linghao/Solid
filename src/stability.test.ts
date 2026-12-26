import { beforeAll, expect, it } from 'vitest'
import { build, decode, encode, materials, ready, type Feature, type Part } from './model'
import { planeFrame } from './frame'
import { topology } from './topology'
import { copyProjection, sourceOptions } from './projection'
import { blankSketch } from './sketch'
import { backupKey, currentKey, persist, startup } from './storage'
import recess from '../examples/recess-case.json'
import flange from '../examples/flange.json'
import plate from '../examples/plate.json'

beforeAll(async () => {
  await ready
})
const load = (value: unknown) => decode(JSON.stringify(value)).part
const sources = (part: Part) => {
  const shape = build(part)
  const mesh = topology(shape)
  return [
    ...sourceOptions(
      { pos: shape.pos, edges: mesh.edges, bounds: shape.bounds, selectable: mesh.projectable },
      planeFrame(1),
    ).values(),
  ]
}

it('projects the post bore and entry independently across sizing, suppression and save', () => {
  const part = load(recess)
  const post = part.features.at(-1)!
  const rims = sources(part).filter((e) => e.source.owner === post.id && e.source.hole)
  expect(rims).toHaveLength(8)
  const first = rims.filter((e) => e.source.hole?.member === 1)
  expect(first.map((e) => (e.type === 'circle' ? e.r : 0)).sort()).toEqual([3, 5.5])
  const sketch = first.reduce((s, edge) => copyProjection(s, edge, false, true), blankSketch())
  const drawing: Feature = { id: 16, kind: 'sketch', name: '盖板定位', p: { plane: 1, offset: 40 }, sketch }
  part.features.push(drawing)
  const after = decode(encode(part)).part
  const changed = after.features.find((f) => f.id === post.id)!
  changed.p.x += 2
  changed.p.bore = 7
  changed.p.head = 12
  const resolved = build(after).resolvedSketches![16]
  for (const c of resolved.curves) {
    expect(resolved.points[c.a][0]).toBeCloseTo(sketch.points[sketch.curves[0].a][0] - 2)
    expect(c.r).toBe(c.sourceEdge!.hole!.rim === 'entry' ? 6 : 3.5)
  }
  changed.off = true
  expect(build(after).resolvedSketches![16]).toBeUndefined()
  changed.off = false
  expect(build(after).resolvedSketches![16]).toEqual(resolved)
  changed.p.form = 1
  expect(() => build(after)).toThrow(/沉孔底部内圆边.*重选/)
})

it('exposes drill entries without confusing the hole and the outside circles', () => {
  const part = load(flange)
  part.features = part.features.filter((f) => [1, 4, 5].includes(f.id))
  const options = sources(part)
  const entries = options.filter((e) => e.source.hole?.rim === 'entry')
  expect(entries.length).toBeGreaterThan(0)
  expect(options.some((e) => !e.source.hole && e.type === 'circle')).toBe(true)
})

it('identifies a split sketch support and accepts a replacement across a round trip', () => {
  const part: Part = {
    schemaVersion: 2,
    unit: 'mm',
    name: '分裂支撑',
    material: 0,
    features: [
      { id: 1, kind: 'box', name: '基体', p: { plane: 1, x: 0, y: 0, w: 60, d: 40, h: 10, offset: 0 } },
      { id: 2, kind: 'cut', name: '浅槽', p: { plane: 1, x: 0, y: 0, w: 6, d: 60, h: 2, offset: 8 } },
      {
        id: 3,
        kind: 'sketch',
        name: '上表面草图',
        p: { plane: 1, offset: 0 },
        face: { owner: 1, sign: 1 },
        sketch: blankSketch(),
      },
    ],
  }
  expect(() => build(part)).toThrow(
    expect.objectContaining({ sketchId: 3, message: expect.stringMatching(/支撑面已消失或分裂/) }),
  )
  part.features[2].face!.sign = -1
  expect(build(decode(encode(part)).part).sketchOffsets![3]).toBe(0)
})

it('preserves the last geometry across 20 cycles and interrupted or full writes', () => {
  const p = load(plate)
  const data = new Map<string, string>()
  let fault = ''
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (key === fault) throw new DOMException('test storage failure', 'QuotaExceededError')
      data.set(key, value)
    },
  }
  persist(storage, p)
  for (let i = 0; i < 20; i++) {
    const names = [p.name, '版本 ' + i, p.name, '版本 ' + i]
    for (const name of names) {
      p.name = name
      persist(storage, p)
      expect(startup(storage).part.name).toBe(name)
    }
    for (const key of [backupKey, currentKey]) {
      fault = key
      p.name = '未写入'
      expect(() => persist(storage, p)).toThrow()
      expect(startup(storage).part.name).toBe('版本 ' + i)
    }
    fault = ''
    data.set(currentKey, '{写入中断')
    const recovered = startup(storage)
    expect(recovered.protect).toBe(true)
    expect(recovered.part.name).toBe('版本 ' + i)
    persist(storage, recovered.part)
    expect(startup(storage).part.name).toBe('版本 ' + i)
    p.name = recovered.part.name
  }
})

it('keeps diameter, thickness, volume and mass within the mesh tolerance at three resolutions', () => {
  const bored = load(flange)
  bored.features = bored.features.filter((f) => [1, 4].includes(f.id))
  for (const features of [bored.features.slice(0, 1), bored.features]) {
    const part = { ...bored, features }
    const volume = Math.PI * (50 ** 2 - (features.length === 2 ? 16 ** 2 : 0)) * 12
    const density = materials[part.material].density
    const results = []
    for (const segments of [64, 128, 256] as const) {
      const shape = build(part, false, undefined, segments)
      const { pos } = shape
      const dimensions = [0, 1, 2].map((axis) => {
        const coords = pos.filter((_, i) => i % 3 === axis)
        return Math.max(...coords) - Math.min(...coords)
      })
      expect(dimensions).toEqual([100, 12, 100])
      const mass = (shape.volume * density) / 1000
      const deviation = Math.abs(volume - shape.volume) / volume
      expect(deviation).toBeLessThan(0.003)
      expect(Math.abs((volume * density) / 1000 - mass)).toBeLessThan((volume * density * 0.003) / 1000)
      results.push(deviation)
      console.log({
        boring: features.length === 2,
        segments,
        dimensions,
        volume: shape.volume,
        exact: volume,
        mass,
      })
    }
    expect(results[2]).toBeLessThan(results[1])
    expect(results[1]).toBeLessThan(results[0])
  }
})
