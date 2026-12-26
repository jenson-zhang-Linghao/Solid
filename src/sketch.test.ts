import { beforeAll, it, expect } from 'vitest'
import { build, ready } from './model'
import { newPart, decode, encode, type Part } from './project'
import { blankSketch, contours, drawCurve, solve, degrees, removeCurve, type Sketch, type Pt } from './sketch'
beforeAll(async () => {
  await ready
})
const plate = () =>
  drawCurve(blankSketch(), 'centerRect', [
    [0, 0],
    [40, 20],
  ])
function project(sketch: Sketch, plane = 1): Part {
  return {
    ...newPart(),
    features: [
      { id: 1, name: '草图1', kind: 'sketch', p: { plane, offset: 0 }, sketch },
      { id: 2, kind: 'profileBoss', name: '拉伸1', p: { h: 10 }, sketchId: 1 },
    ],
  }
}
it('resolves shared line and three-point arc endpoints in reverse order', () => {
  const line = drawCurve(blankSketch(), 'line', [
    [-10, 0],
    [10, 0],
  ])
  const cap = drawCurve(line, 'arc', [
    [-10, 0],
    [10, 0],
    [0, 10],
  ])
  expect(contours(cap).loops).toHaveLength(1)
  expect(build(project(cap)).volume).toBeCloseTo(1570, 0)
  expect(() =>
    drawCurve(line, 'arc', [
      [1, 0],
      [2, 0],
      [3, 0],
    ]),
  ).toThrow(/共线/)
})
it('tracks two nested loops, selectable by stable ID, on all three planes', () => {
  const shape = drawCurve(plate(), 'disk', [
    [0, 0],
    [4, 0],
  ])
  const { loops } = contours(shape)
  expect(loops.length).toBe(2)
  for (const plane of [0, 1, 2]) {
    const p = project(shape, plane)
    expect(build(p).volume).toBeCloseTo(31497.547, 2)
    p.features[1].loops = [loops[1].id]
    expect(build(p).volume).toBeCloseTo(502.453, 2)
    p.features[1].loops = [224]
    expect(() => build(p)).toThrow(/失效/)
  }
})
it('drives a centered plate and updates two mirrored holes with fixed edge offsets', () => {
  let s = drawCurve(
    drawCurve(plate(), 'disk', [
      [-20, 0],
      [-16, 0],
    ]),
    'disk',
    [
      [20, 0],
      [24, 0],
    ],
  )
  const [first, second, , , left, right] = s.curves
  expect(degrees(s)).toBe(8)
  s.rules.push(
    { kind: 'length', a: first.a, b: first.b, value: 120 },
    { kind: 'length', a: second.a, b: second.b, value: 40 },
    { kind: 'dx', a: first.a, b: left.a, value: 20 },
    { kind: 'y', a: left.a, value: 0 },
    { kind: 'mirror', a: left.a, b: right.a },
    { kind: 'radius', a: left.id, value: 4 },
    { kind: 'radius', a: right.id, value: 4 },
  )
  s = solve(s)
  expect(degrees(s)).toBe(0)
  expect(s.points[left.a][0]).toBeCloseTo(-40)
  expect(s.points[right.a][0]).toBeCloseTo(40)
  const restored = decode(encode(project(s))).part
  expect(build(restored).volume).toBeCloseTo(46995.094, 2)
  const conflict = structuredClone(s)
  conflict.rules.push({ kind: 'x', a: left.a, value: 0 })
  expect(() => solve(conflict)).toThrow(/冲突/)
  expect(s.points[left.a][0]).toBeCloseTo(-40)
})
it('can dynamically cut both directions and retains links after changing thickness', () => {
  const holes = drawCurve(blankSketch(), 'disk', [
    [0, 0],
    [4, 0],
  ])
  for (const plane of [0, 1, 2]) {
    const p = project(plate(), plane)
    p.features.push(
      { id: 3, name: '草图2', kind: 'sketch', sketch: holes, p: { plane, offset: 3 } },
      { id: 4, name: '贯穿', kind: 'profileCut', p: { h: 1 }, sketchId: 3, through: true },
    )
    for (const height of [10, 16]) {
      p.features[1].p.h = height
      expect(build(p).volume / height).toBeCloseTo(3149.7547, 3)
    }
  }
})
it('identifies open, crossing and duplicate edges and ignores construction geometry', () => {
  expect(contours(removeCurve(plate(), plate().curves[0].id)).error).toMatch(/闭合/)
  let s = blankSketch()
  const poly: Pt[] = [
    [0, 0],
    [10, 10],
    [0, 10],
    [10, 0],
  ]
  for (const [i, a] of poly.entries()) s = drawCurve(s, 'line', [a, poly[(i + 1) % 4]])
  expect(contours(s).error).toMatch(/相交/)
  expect(
    contours(
      drawCurve(plate(), 'line', [
        [-40, -20],
        [40, -20],
      ]),
    ).bad.length,
  ).toBeGreaterThan(0)
  expect(
    contours(
      drawCurve(
        plate(),
        'line',
        [
          [-40, -20],
          [40, -20],
        ],
        true,
      ),
    ).loops,
  ).toHaveLength(1)
})

import driven from '../examples/driven-plate.json'
import { Preview } from './preview'
it('rebuilds the complete driven example, including mirrored subtraction and dependency suppression', () => {
  const p = decode(JSON.stringify(driven)).part
  const [sketch, base, hole] = p.features
  expect(degrees(sketch.sketch!)).toBe(0)
  expect(build(p).volume).toBeCloseTo(30995.094, 2)
  sketch.sketch!.rules.find((r) => r.value === 80)!.value = 120
  sketch.sketch = solve(sketch.sketch!)
  expect(sketch.sketch.points[9][0]).toBeCloseTo(-40)
  base.p.h = 16
  expect(build(p).volume).toBeCloseTo(75192.15, 1)
  hole.off = true
  expect(build(p).volume).toBeCloseTo(76800)
  base.off = true
  expect(build(p).volume).toBe(0)
})
it('keeps the latest preview and discards obsolete results', () => {
  const ids: number[] = [],
    done: number[] = []
  const worker = {
    postMessage: ({ id }: { id: number }) => ids.push(id),
    onmessage: (_: unknown) => {},
    terminate: () => {},
  }
  const processor = new Preview(() => worker as unknown as Worker)
  for (let i = 0; i < 3; i++) processor.request({ part: newPart(), section: false }, (r) => done.push(r.id))
  expect(ids).toEqual([1])
  worker.onmessage({ data: { id: 1 } })
  expect(ids).toEqual([1, 3])
  expect(done).toEqual([])
  worker.onmessage({ data: { id: 3 } })
  expect(done).toEqual([3])
  processor.dispose()
})
