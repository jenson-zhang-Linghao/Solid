import { it, expect, beforeAll } from 'vitest'
import { build, decode, encode, newPart, ready, reorderFeature, type Feature, type Part } from './model'
import { blankSketch, drawCurve, type Pt } from './sketch'
import { patternPoses } from './solidFeatures'
import bodyPair from '../examples/body-pair.json'

beforeAll(async () => {
  await ready
})
const box = (id: number, x = 0, offset = 0, h = 10): Feature => ({
  id,
  name: '板 ' + id,
  kind: 'box',
  p: { plane: 1, w: 40, d: 30, x, y: 0, offset, h },
})
function sketch(id: number, a: Pt, b: Pt, offset: number, owner?: number): Feature {
  return {
    id,
    name: '轮廓 ' + id,
    kind: 'sketch',
    sketch: drawCurve(blankSketch(), 'rect', [a, b]),
    p: { plane: 1, offset },
    face: owner ? { owner, sign: 1 } : undefined,
  }
}
const part = (...features: Feature[]): Part => ({ ...newPart(), features })
it('reorders independent features while preserving parent references', () => {
  const p = part(box(1), { ...box(2, 50), newBody: true }, sketch(3, [-4, -3], [4, 3], 0, 1))
  expect(reorderFeature(p, 2, 0).features.map((f) => f.id)).toEqual([2, 1, 3])
  const moved = build(reorderFeature(p, 2, 0))
  expect(moved.volume).toBe(build(p).volume)
  expect(moved.bodies?.map((b) => b.id)).toEqual([2, 1])
  expect(() => reorderFeature(p, 1, 3)).toThrow(/轮廓 3.*板 1/)
  expect(p.features.map((f) => f.id)).toEqual([1, 2, 3])
})
it('resolves the next face, a changing specific face and a two-sided extrusion', () => {
  const cut: Feature = {
    id: 3,
    kind: 'profileCut',
    name: '到下一面切除',
    sketchId: 2,
    reverse: true,
    extrusion: { kind: 'next' },
    p: { h: 3 },
  }
  const block = box(1, 0, 0, 18)
  const p = part(block, sketch(2, [-4, -3], [4, 3], 0, 1), cut)
  expect(build(p).extrusions![3]).toEqual({ start: 0, depth: 18 })
  expect(build(p).volume).toBe(21600 - 48 * 18)
  const boss: Feature = {
    id: 3,
    kind: 'profileBoss',
    name: '到指定面凸台',
    sketchId: 2,
    extrusion: { kind: 'face', face: { owner: 1, sign: 1 }, plane: 1 },
    p: { h: 8 },
  }
  const other = part(block, sketch(2, [18, -4], [23, 4], 0), boss)
  expect(build(other).extrusions![3]).toEqual({ start: 0, depth: 18 })
  block.p.h = 25
  expect(build(other).extrusions![3].depth).toBe(25)
  boss.extrusion = { kind: 'twoSides', back: 5 }
  expect(build(other).extrusions![3]).toEqual({ start: -5, depth: 13 })
})
it('copies multiple sources in two directions and skips selected positions', () => {
  const first = box(1, 0, 0, 4)
  first.p.w = first.p.d = 3
  const second = box(2, 7, 0, 4)
  second.p.w = second.p.d = 4
  const array: Feature = {
    id: 3,
    kind: 'linear',
    name: '双向多源阵列',
    p: { axis: 0, count: 3, step: 16 },
    pattern: { sources: [1, 2], second: { axis: 2, step: 12, count: 2 }, skip: [2, 4] },
  }
  const p = part(first, second, array)
  expect(patternPoses(array).map((pose) => pose.kind === 'translation' && pose.delta)).toEqual([
    [32, 0, 0],
    [16, -12, 0],
    [32, -12, 0],
  ])
  expect(build(p).solids).toBe(8)
  expect(build(decode(encode(p)).part).volume).toBeCloseTo(400, 6)
  const datum: Feature = {
    id: 4,
    kind: 'plane',
    name: '镜像面',
    p: { plane: 2, offset: 65, tilt: 15, azimuth: 0 },
  }
  p.features.push(datum, {
    id: 5,
    kind: 'mirror',
    name: '斜面镜像',
    pattern: { sources: [1, 2], plane: 4 },
    p: { axis: 0, offset: 0 },
  })
  expect(build(p).solids).toBe(10)
})
it('uses a versioned metric thread to rebuild the bore and checks engagement depth', () => {
  const hole: Feature = {
    id: 2,
    kind: 'drill',
    name: '螺纹孔',
    face: { owner: 1, sign: 1 },
    thread: { standard: 'ISO261-coarse-v1', size: 'M6', depth: 6 },
    p: { plane: 1, x: 0, y: 0, form: 1, diameter: 6.6, head: 11, depth: 4, h: 8 },
  }
  const p = part(box(1, 0, 0, 12), hole)
  const first = build(p).volume
  expect(14400 - first).toBeCloseTo(64 * Math.sin(Math.PI / 64) * 2.5 ** 2 * 8, 5)
  hole.thread!.size = 'M8'
  expect(build(p).volume).toBeLessThan(first)
  hole.thread!.depth = 13
  hole.through = true
  expect(() => build(p)).toThrow(/有效深度/)
})
it('keeps named bodies separate, and cuts only the chosen target while preserving the tool', () => {
  const a = box(1),
    b = { ...box(2, 20), newBody: true }
  const p = part(a, b)
  p.bodyOptions = { 2: { name: '工具板', hidden: true } }
  const before = build(p)
  expect(before.bodies?.map((b) => b.volume)).toEqual([12000, 12000])
  expect(before.solids).toBe(2)
  const operation: Feature = {
    id: 3,
    kind: 'bodyBoolean',
    name: '切除左板',
    targetBody: 1,
    toolBody: 2,
    p: { mode: 2, keep: 1 },
  }
  p.features.push(operation)
  const result = build(decode(encode(p)).part)
  expect(result.bodies?.map((b) => [b.name, b.volume, b.hidden])).toEqual([
    ['实体 1', 6000, false],
    ['工具板', 12000, true],
  ])
  operation.p.mode = 3
  operation.p.keep = 2
  expect(build(p).bodies?.map((b) => b.volume)).toEqual([6000])
  expect(build(decode(JSON.stringify(bodyPair)).part).solids).toBe(2)
})
