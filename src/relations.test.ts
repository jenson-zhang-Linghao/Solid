import { it, expect } from 'vitest'
import {
  arcData,
  blankSketch,
  contours,
  drawCurve,
  degrees,
  dist,
  removeCurve,
  solve,
  validateSketch,
  type Pt,
  type Sketch,
  type PairKind,
} from './sketch'
import { decode, encode, newPart } from './project'

const lines = () =>
  drawCurve(
    drawCurve(blankSketch(), 'line', [
      [0, 0],
      [20, 0],
    ]),
    'line',
    [
      [0, 10],
      [22, 17],
    ],
  )
function pair(s: Sketch, kind: PairKind) {
  const [a, b] = s.curves
  return solve({ ...s, rules: [...s.rules, { kind, a: a.id, b: b.id }] })
}
it('constrains line directions and lengths and keeps them during a drag', () => {
  for (const kind of ['parallel', 'perpendicular'] as const) {
    const s = lines()
    const u = pair(s, kind)
    expect(degrees(u)).toBe(degrees(s) - 1)
    const v = pair(u, 'equalLength')
    const [a, b] = v.curves
    const moved = solve(v, { id: b.a, to: [-5, 9] })
    const p = moved.points
    expect(dist(p[b.a], [-5, 9])).toBeLessThan(1e-5)
    expect(dist(p[b.a], p[b.b!])).toBeCloseTo(dist(p[a.a], p[a.b!]), 6)
    const axis = kind === 'parallel' ? 1 : 0
    expect(p[b.a][axis]).toBeCloseTo(p[b.b!][axis], 6)
  }
})
it('solves a right angle from an initially parallel unconstrained line', () => {
  const s = drawCurve(
    drawCurve(blankSketch(), 'line', [
      [0, 0],
      [20, 0],
    ]),
    'line',
    [
      [0, 10],
      [20, 10],
    ],
  )
  s.rules.pop()
  const u = pair(s, 'perpendicular')
  const second = s.curves[1]
  expect(u.points[second.a][0]).toBeCloseTo(u.points[second.b!][0], 6)
  expect(dist(u.points[second.a], u.points[second.b!])).toBeCloseTo(20, 6)
})
it('maintains line-circle tangency when changing diameter on either side', () => {
  for (const sign of [-1, 1]) {
    const s = drawCurve(
      drawCurve(
        blankSketch(),
        'line',
        [
          [-15, 0],
          [15, 0],
        ],
        true,
      ),
      'disk',
      [
        [0, 10 * sign],
        [4, 10 * sign],
      ],
    )
    const [line, c] = s.curves
    s.rules.push({ kind: 'y', a: line.a, value: 0 }, { kind: 'radius', a: c.id, value: 4 })
    const u = pair(s, 'tangent')
    expect(u.points[c.a][1]).toBeCloseTo(sign * 4, 6)
    u.rules.find((r) => r.kind === 'radius')!.value = 7
    const v = solve(u)
    expect(v.points[c.a][1]).toBeCloseTo(sign * 7, 6)
    expect(v.curves[1].r).toBeCloseTo(7)
  }
})
it('constrains equal, externally tangent circles, including after reloading', () => {
  let s = drawCurve(
    drawCurve(blankSketch(), 'disk', [
      [0, 0],
      [4, 0],
    ]),
    'disk',
    [
      [16, 0],
      [22, 0],
    ],
  )
  s.rules.push({ kind: 'radius', a: s.curves[0].id, value: 4 })
  s = pair(pair(s, 'equalRadius'), 'externalTangent')
  const p = newPart()
  p.features.push({ id: 1, name: '草图', kind: 'sketch', p: { plane: 1, offset: 0 }, sketch: s })
  const restored = decode(encode(p)).part.features[0].sketch!
  expect(restored.curves[1].r).toBeCloseTo(4)
  expect(dist(...(restored.curves.map((c) => restored.points[c.a]) as [Pt, Pt]))).toBeCloseTo(8)
})
it('handles common line-arc endpoints with a well-conditioned tangent equation', () => {
  let s = drawCurve(
    drawCurve(blankSketch(), 'line', [
      [-20, 0],
      [0, 0],
    ]),
    'arc',
    [
      [0, 0],
      [0, 10],
      [4, 5],
    ],
  )
  const f = degrees(s)
  s = pair(s, 'tangent')
  const c = s.curves[1],
    p = s.points
  expect(arcData(p[c.a], p[c.b!], p[c.via!]).o[0]).toBeCloseTo(p[c.a][0], 6)
  expect(degrees(s)).toBe(f - 1)
})
it('rejects invalid and duplicate links, drops references only to a deleted curve', () => {
  const s = pair(lines(), 'parallel')
  const [a, b] = s.curves
  for (const r of [
    { kind: 'parallel', a: b.id, b: a.id },
    { kind: 'parallel', a: a.id, b: 888 },
    { kind: 'tangent', a: a.id, b: b.id },
    { kind: 'equalLength', a: a.id, b: a.id },
  ] as const)
    expect(() => validateSketch({ ...s, rules: [...s.rules, r] })).toThrow()
  expect(() => pair(s, 'perpendicular')).toThrow()
  const u = drawCurve(s, 'disk', [
    [6, 3],
    [7, 3],
  ])
  expect(removeCurve(u, u.curves[2].id).rules).toEqual(s.rules)
  expect(removeCurve(s, b.id).rules).toHaveLength(1)
})
it.each([
  [24, 0],
  [0, -24],
  [18, 16],
])('rebuilds a slot along (%d,%d) after changing both dimensions', (x, y) => {
  const s = drawCurve(blankSketch(), 'slot', [
    [0, 0],
    [x, y],
    [x + 5, y],
  ])
  expect(degrees(s)).toBe(x * y ? 3 : 2)
  expect(contours(s).loops).toHaveLength(1)
  s.rules.find((r) => r.kind === 'radius')!.value = 8
  s.rules.find((r) => r.kind === 'length')!.value = 60
  const v = solve(s)
  for (const c of v.curves) {
    const a = v.points[c.a],
      b = v.points[c.b!]
    if (c.type === 'line') expect(dist(a, b)).toBeCloseTo(60, 6)
    else {
      const arc = arcData(a, b, v.points[c.via!])
      expect(arc.r).toBeCloseTo(8, 6)
      expect(Math.abs(arc.sweep)).toBeCloseTo(Math.PI, 6)
    }
  }
  expect(contours(v).loops).toHaveLength(1)
  const moved = solve(v, { id: v.curves[0].a, to: [14, -7] })
  expect(dist(moved.points[v.curves[0].a], [14, -7])).toBeLessThan(1e-5)
  expect(() => validateSketch(removeCurve(v, v.curves[1].id))).not.toThrow()
})

it('keeps a free circle the same size when adding tangency, but respects fixed centers', () => {
  const s = drawCurve(
    drawCurve(blankSketch(), 'line', [
      [-20, 0],
      [20, 0],
    ]),
    'disk',
    [
      [0, 12],
      [4, 12],
    ],
  )
  const [line, circle] = s.curves
  const u = pair(s, 'tangent')
  expect(u.curves[1].r).toBeCloseTo(4, 6)
  expect(degrees(s) - degrees(u)).toBe(1)
  s.rules.push({ kind: 'y', a: line.a, value: 0 }, { kind: 'y', a: circle.a, value: 12 })
  const v = pair(s, 'tangent')
  expect(v.curves[1].r).toBeCloseTo(12, 6)
})
