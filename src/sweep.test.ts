import { beforeAll, it, expect } from 'vitest'
import {
  build,
  ready,
  decode,
  encode,
  dependencies,
  removeBranch,
  newPart,
  defaults,
  type Part,
} from './model'
import { drawCurve, blankSketch, degrees, solve, type Pt, type Sketch } from './sketch'
import { sweepPath } from './sweep'
import sample from '../examples/serpentine.json'
import { unsupportedStep } from './step'
beforeAll(async () => {
  await ready
})
const example = () => decode(JSON.stringify(sample)).part
const lines = (...pts: Pt[]) =>
  pts.slice(1).reduce((s, v, i) => drawCurve(s, 'line', [pts[i], v]), blankSketch())
const p = { diameter: 10, wall: 2, bend: 10 }
function sweep(sketch: Sketch, params = p): Part {
  return {
    ...newPart(),
    features: [
      { id: 1, kind: 'sketch', name: '路径', sketch, p: { ...defaults.sketch } },
      { id: 2, name: '管', kind: 'sweep', p: params, sketchId: 1 },
    ],
  }
}
function check(part: Part, length: number, area: number) {
  const m = build(part)
  expect(m.solids).toBe(1)
  expect(Math.abs(m.volume / (area * length) - 1)).toBeLessThan(0.002)
  expect(unsupportedStep(part)).toBeUndefined()
}
it('rebuilds the fully constrained serpentine and propagates dimensions and suppression', () => {
  const part = example(),
    s = part.features[0].sketch!
  expect(degrees(s)).toBe(0)
  const length = 576 - 6 * 16 * (2 - Math.PI / 2)
  expect(sweepPath(s, part.features[1].p).length).toBeCloseTo(length, 7)
  check(part, length, 28 * Math.PI)
  s.rules.find((r) => r.value === 36)!.value = 42
  part.features[0].sketch = solve(s)
  check(decode(encode(part)).part, length + 18, 28 * Math.PI)
  part.features[0].off = true
  expect(dependencies(part.features).disabled.has(2)).toBe(true)
  expect(build(part).volume).toBe(0)
  expect(removeBranch(part, 1).features).toHaveLength(0)
})
it('sweeps reversed and unordered lines with tangent elbows on an oblique plane', () => {
  const s = lines([40, 30], [40, 0])
  const path = drawCurve(
    drawCurve(s, 'line', [
      [0, 0],
      [40, 0],
    ]),
    'line',
    [
      [10, 9],
      [5, 0],
    ],
    true,
  )
  const part = sweep(path, { ...p, wall: 0 })
  part.features.unshift({
    kind: 'plane',
    id: 3,
    name: '斜面',
    p: { plane: 1, offset: 8, tilt: -38, azimuth: 40 },
  })
  part.features[1].planeId = 3
  check(part, 50 + 5 * Math.PI, 25 * Math.PI)
})
it('supports circles, closed hollow loops and exactly touching fillet trims', () => {
  const circle = drawCurve(blankSketch(), 'disk', [
    [5, 2],
    [35, 2],
  ])
  check(sweep(circle), 60 * Math.PI, 16 * Math.PI)
  const s = lines([0, 0], [40, 0], [40, 20], [0, 20], [0, 0])
  check(sweep(s), 40 + 20 * Math.PI, 16 * Math.PI)
})
it('retains sketched tangent arcs and rejects non-tangent arcs', () => {
  const s = lines([0, 0], [40, 0])
  const arc = drawCurve(s, 'arc', [
    [40, 0],
    [40, 30],
    [55, 15],
  ])
  check(sweep(arc), 40 + 15 * Math.PI, 16 * Math.PI)
  expect(() =>
    sweepPath(
      drawCurve(s, 'arc', [
        [40, 0],
        [40, 30],
        [50, 15],
      ]),
      p,
    ),
  ).toThrow(/相切/)
})
it('blocks invalid section parameters, branches, kinks, disjoint paths and collisions', () => {
  const s = lines([0, 0], [40, 0], [40, 30])
  expect(() => build(sweep(s, { ...p, wall: 5 }))).toThrow(/壁厚/)
  expect(() => sweepPath(s, { ...p, bend: 4 })).toThrow(/弯曲半径/)
  expect(() => sweepPath(s, { ...p, bend: 35 })).toThrow(/不够长/)
  expect(() =>
    sweepPath(
      drawCurve(s, 'line', [
        [40, 0],
        [70, 0],
      ]),
      p,
    ),
  ).toThrow(/分叉/)
  expect(() =>
    sweepPath(
      drawCurve(s, 'line', [
        [2, 2],
        [7, 7],
      ]),
      p,
    ),
  ).toThrow(/连续/)
  expect(() => sweepPath(lines([0, 0], [50, 0], [50, 50], [25, 50], [25, -20]), p)).toThrow(/自交/)
  expect(() => sweepPath(lines([0, 0], [60, 0], [60, 60], [0, 60], [0, 5]), p)).toThrow(/自交/)
  expect(sweepPath(lines([0, 0], [60, 0], [60, 60], [0, 60], [0, 6]), p).closed).toBe(false)
  expect(() => sweepPath(lines([0, 0], [40, 0], [20, 0]), p)).toThrow(/折返/)
})
it('rejects a grazing non-adjacent run and keeps near clearance, including reversed paths', () => {
  const pts: Pt[] = [
    [0, 0],
    [60, 0],
    [60, 50],
    [-50, 50],
    [-50, 10],
    [20, 10],
  ]
  expect(() => sweepPath(lines(...pts), p)).toThrow(/自交/)
  pts[4][1] = pts[5][1] = 10.05
  const a = sweepPath(lines(...pts), p)
  expect(sweepPath(lines(...pts.reverse()), p).length).toBeCloseTo(a.length, 6)
})
it('rebuilds a straight pipe under pattern, mirror and suppression', () => {
  const part = sweep(lines([0, 0], [40, 0]))
  part.features.push({ id: 3, kind: 'linear', sourceId: 2, name: '阵列', p: { axis: 2, step: 24, count: 3 } })
  const m = build(part)
  expect(m.solids).toBe(3)
  expect(m.volume / (40 * 16 * Math.PI * 3)).toBeCloseTo(1, 2)
  part.features[2] = { id: 3, kind: 'mirror', name: '镜像', sourceId: 2, p: { axis: 0, offset: -25 } }
  expect(build(part).solids).toBe(2)
  part.features[0].off = true
  expect([...dependencies(part.features).disabled]).toEqual([1, 2, 3])
})
it('uses the face height and the sketch offset when the supporting box is resized', () => {
  const part = sweep(lines([-10, 0], [10, 0]))
  part.features.unshift({ id: 4, name: '底板', kind: 'box', p: { ...defaults.box, h: 10 } })
  part.features[1].face = { owner: 4, sign: 1 }
  part.features[1].p.offset = 12
  for (const h of [10, 18]) {
    part.features[0].p.h = h
    const m = build(part)
    expect(m.solids).toBe(2)
    let high = -Infinity
    for (let i = 1; i < m.pos.length; i += 3) high = Math.max(high, m.pos[i])
    expect(high).toBeCloseTo(h + 17, 5)
  }
})
it('accepts only upstream sketches and excludes extrusion parameters', () => {
  const part = example()
  part.features[1].loops = [1]
  expect(() => build(part)).toThrow(/不支持轮廓/)
  delete part.features[1].loops
  part.features[1].sketchId = 3
  expect(() => build(part)).toThrow(/路径草图/)
})
