import { beforeAll, expect, it } from 'vitest'
import { build, decode, encode, ready, newPart, type Feature, type Part } from './model'
import { blankSketch, contours, dist, drawCurve, solve, arcData, SketchConflict, type Pt } from './sketch'
import { offsetContour, sketchCorner, trimOrExtend } from './sketchEditing'
import {
  captureConfiguration,
  configurationPart,
  initialDesignTable,
  resolveParameters,
  snapshot,
} from './parameters'
import { faceBasis, topology } from './topology'
import { projectReference, copyProjection } from './projection'
import { planeFrame, projectPoint } from './frame'
import draft from '../examples/drafted-base.json'

beforeAll(async () => {
  await ready
})
const box = (id: number, x = 0): Feature => ({
  id,
  kind: 'box',
  name: '板 ' + id,
  p: { plane: 1, x, y: 0, w: 60, d: 40, h: 10, offset: 0 },
})
const drawing = (id: number, sketch: Feature['sketch']): Feature => ({
  id,
  kind: 'sketch',
  name: '截面 ' + id,
  p: { plane: 1, offset: 0 },
  sketch,
})
const extrusion = (id: number, sketchId: number): Feature => ({
  id,
  kind: 'profileBoss',
  name: '拉伸 ' + id,
  p: { h: 5 },
  sketchId,
})

it('solves driving angles, point-on-line and tangent arcs, and identifies conflicting dimensions', () => {
  let s = drawCurve(blankSketch(), 'line', [
    [0, 0],
    [12, 0],
  ])
  s = drawCurve(s, 'line', [
    [0, 0],
    [7, 9],
  ])
  const [a, b] = s.curves
  s.rules.push({ kind: 'angle', a: a.id, b: b.id, value: 30 })
  const solved = solve(s)
  const [x, y] = solved.points[b.b!]
  const [u, v] = solved.points[b.a]
  expect(Math.atan2(y - v, x - u)).toBeCloseTo(Math.PI / 6)
  const impossible = structuredClone(solved)
  impossible.rules.push({ kind: 'perpendicular', a: a.id, b: b.id })
  expect(() => solve(impossible)).toThrow(SketchConflict)
  expect(() => solve(impossible)).toThrow(/夹角|垂直/)
  let p = drawCurve(blankSketch(), 'line', [
    [0, 0],
    [10, 0],
  ])
  p = drawCurve(p, 'line', [
    [4, 3],
    [4, 6],
  ])
  p.rules.push({ kind: 'pointOnLine', a: p.curves[1].a, b: p.curves[0].id })
  const points = solve(p).points
  expect(points[p.curves[1].a][1]).toBeCloseTo(points[p.curves[0].a][1])
  let arcs = drawCurve(blankSketch(), 'arc', [
    [-10, 0],
    [0, 0],
    [-5, 5],
  ])
  arcs = drawCurve(arcs, 'arc', [
    [0, 0],
    [10, 0],
    [5, -4],
  ])
  arcs.rules.push({ kind: 'tangent', a: arcs.curves[0].id, b: arcs.curves[1].id })
  const joined = solve(arcs)
  const center = (e: (typeof arcs.curves)[number]) =>
    arcData(joined.points[e.a], joined.points[e.b!], joined.points[e.via!]).o
  const [o1, o2] = joined.curves.map(center)
  const common = joined.points[joined.curves[0].b!]
  expect((o1[0] - common[0]) * (o2[1] - common[1]) - (o2[0] - common[0]) * (o1[1] - common[1])).toBeCloseTo(0)
})

it('trims and extends real line and arc intersections, and offsets line and arc loops for extrusion', () => {
  let s = drawCurve(blankSketch(), 'line', [
    [-9, 0],
    [9, 0],
  ])
  s = drawCurve(s, 'arc', [
    [-4, 0],
    [4, 0],
    [0, 4],
  ])
  const line = s.curves[0],
    arc = s.curves[1]
  const t = trimOrExtend(s, line, arc, 'a', false)
  expect(t.points[t.curves.find((e) => e.id === line.id)!.a]).toEqual([-4, 0])
  let ex = drawCurve(blankSketch(), 'line', [
    [0, 0],
    [3, 0],
  ])
  ex = drawCurve(ex, 'line', [
    [6, -3],
    [6, 3],
  ])
  const e = trimOrExtend(ex, ex.curves[0], ex.curves[1], 'b', true)
  const first = e.curves.find((f) => f.id === ex.curves[0].id)!
  expect(e.points[first.b!]).toEqual([6, 0])
  expect(ex.points[ex.curves[0].b!]).toEqual([3, 0])
  const rect = drawCurve(blankSketch(), 'rect', [
    [0, 0],
    [40, 20],
  ])
  const joined = sketchCorner(rect, rect.curves[0], rect.curves[1], 4, true)
  const ring = offsetContour(joined, joined.curves[0].id, 2)
  expect(contours(ring).loops).toHaveLength(2)
  const p = { ...newPart(), features: [drawing(1, ring), extrusion(2, 1)] }
  expect(build(p).volume).toBeGreaterThan(900)
  expect(build(p).volume).toBeLessThan(1200)
  const beveled = sketchCorner(rect, rect.curves[1], rect.curves[2], 3, false)
  expect(contours(beveled).loops[0].members).toHaveLength(5)
  expect(rect.rules).toHaveLength(4)
})

it('builds an exact ellipse profile and a closed profile containing a cubic spline', () => {
  let s = drawCurve(blankSketch(), 'spline', [
    [-30, 0],
    [30, 0],
    [-25, 32],
    [25, 32],
  ])
  s = drawCurve(s, 'line', [
    [30, 0],
    [-30, 0],
  ])
  s = drawCurve(s, 'ellipse', [
    [0, 12],
    [8, 12],
    [0, 16],
  ])
  const p = { ...newPart(), features: [drawing(1, s), extrusion(2, 1)] }
  expect(contours(s).loops).toHaveLength(2)
  expect(build(decode(encode(p)).part).volume).toBeGreaterThan(2000)
  expect(build(p).solids).toBe(1)
})

it('assigns a sloping face to a sketch and blind hole, and follows its generated draft face', () => {
  const part = decode(JSON.stringify(draft)).part
  part.features = part.features.slice(0, 2)
  const before = build(part)
  const data = topology(before)
  const face = [...data.surfaces.values()].find((f) => f.basis && f.owner === 2)!
  expect(face).toBeDefined()
  const vertices = [...new Set(face.triangles.flatMap((i) => [...before.index.slice(i * 3, i * 3 + 3)]))]
  const center = [0, 1, 2].map(
    (j) => vertices.reduce((n, i) => n + before.pos[i * 3 + j], 0) / vertices.length,
  )
  const center2d = projectPoint(face.basis!, center)
  const drill: Feature = {
    id: 3,
    kind: 'drill',
    name: '斜面盲孔',
    face: face.support,
    p: {
      plane: face.plane ?? 1,
      x: center2d[0],
      y: center2d[1],
      diameter: 4,
      form: 1,
      head: 8,
      depth: 1,
      h: 6,
    },
  }
  part.features.push(drill)
  const bored = build(part)
  expect(before.volume - bored.volume).toBeCloseTo(Math.PI * 24, 1)
  expect(bored.sketchFrames![3]).toBeDefined()
  const pad = drawing(4, drawCurve(blankSketch(), 'disk', [center2d, [center2d[0] + 5, center2d[1]]]))
  pad.face = face.support
  pad.p.plane = face.plane ?? 1
  part.features.push(pad, extrusion(5, 4))
  expect(build(part).volume - bored.volume).toBeCloseTo(Math.PI * 125, 0)
  part.features[1].p.angle = 13
  const changed = build(decode(encode(part)).part)
  expect(changed.sketchFrames![4].n).not.toEqual(bored.sketchFrames![3].n)
  expect(changed.solids).toBe(1)
  expect(
    faceBasis(
      { u: [0.6, 0, -0.8], v: [0, 1, 0], n: [0.8, 0, 0.6] },
      { owner: 2, sign: 1, surface: 'p1', frameAxis: 0 },
      { owner: 2, sign: 1, surface: 'p1', frameAxis: 1 },
    )!.u,
  ).toEqual([0, 1, 0])
})

it('projects a complete spatial circle as an ellipse and keeps a partial arc on a parallel plane', () => {
  const part: Part = {
    ...newPart(),
    features: [{ id: 1, kind: 'circle', name: '圆柱', p: { plane: 1, x: 0, y: 0, r: 14, h: 10, offset: 0 } }],
  }
  const shape = build(part)
  const reference = { ...topology(shape), pos: shape.pos }
  const ellipse = projectReference(reference, planeFrame(1, 30)).edges.find((e) => e.type === 'ellipse')!
  expect(ellipse).toBeDefined()
  expect(copyProjection(blankSketch(), ellipse, false).curves[0].type).toBe('ellipse')
  let s = drawCurve(blankSketch(), 'arc', [
    [-12, 0],
    [12, 0],
    [0, 12],
  ])
  s = drawCurve(s, 'line', [
    [12, 0],
    [-12, 0],
  ])
  const sector = build({ ...newPart(), features: [drawing(1, s), extrusion(2, 1)] })
  const projected = projectReference({ ...topology(sector), pos: sector.pos }, 1)
  expect(projected.edges.some((e) => e.type === 'arc')).toBe(true)
})

it('drives two features from one expression and keeps two design configurations independent', () => {
  const part: Part = {
    ...newPart(),
    features: [box(1), box(2, 100)],
    parameters: {
      variables: [{ name: '壁厚', expression: '2 + 3' }],
      bindings: [
        { feature: 1, parameter: 'h', expression: '壁厚' },
        { feature: 2, parameter: 'h', expression: '2 * 壁厚' },
      ],
    },
  }
  const v = resolveParameters(part)
  expect(v.features.map((f) => f.p.h)).toEqual([5, 10])
  expect(build(v).volume).toBe(36000)
  const table = initialDesignTable(v)
  table.options.push({ name: '窄版', values: snapshot(v) })
  table.options[1].values[1].p.w = 50
  table.options[1].values[2].off = true
  const narrow = configurationPart(v, table, '窄版')
  expect(build(narrow).volume).toBe(10000)
  const roundtrip = decode(encode(narrow)).part
  expect(roundtrip.designTable!.active).toBe('窄版')
  const full = configurationPart(roundtrip, captureConfiguration(roundtrip), '默认')
  expect(build(full).volume).toBe(36000)
  full.parameters!.variables[0].expression = '壁厚 / 2'
  expect(() => build(full)).toThrow(/循环引用.*壁厚/)
})
