import { beforeAll, describe, expect, it } from 'vitest'
import { build, interferenceVolumes, ready } from './model'
import { decode, defaults, encode, newPart, type Feature, type Part } from './project'
import { exportFlatDxf, importDxf } from './dxf'
import { contours } from './sketch'
import { weldCutCsv, weldCutList } from './weldments'
import type { XYZ } from './advancedSpec'
import type { Shape } from './model'
import fabrication from '../examples/fabrication.json'

beforeAll(() => ready)
it('内置制造样件重建盖板、钣金和两根斜接型材', () => {
  const built = build(decode(JSON.stringify(fabrication)).part)
  expect(built.solids).toBe(4)
  expect(built.sheetPatterns?.[8].bends).toHaveLength(2)
  expect(built.cutItems).toHaveLength(2)
})
const f = (id: number, kind: string, patch: Partial<Feature> = {}): Feature => ({
  id,
  kind,
  name: kind + ' ' + id,
  p: { ...defaults[kind] },
  ...patch,
})
const part = (...features: Feature[]): Part => ({ ...newPart(), features })
const panel = (id: number, left: number, right: number, bottom = 0, top = 25, z = 0) =>
  f(id, 'surfacePatch', {
    boundary: {
      corners: [
        [left, bottom, z],
        [right, bottom, z],
        [right, top, z],
        [left, top, z],
      ],
    },
  })
const sheet = f(1, 'sheetBase', { p: { w: 60, d: 50, thickness: 2, kFactor: 0.4 } })
const fold = (id: number, parent: number, angle: number, length: number) =>
  f(id, 'sheetBend', { sheetParent: parent, p: { length, bendRadius: 3, bendAngle: angle } })
const member = (id: number, a: XYZ, b: XYZ) => f(id, 'weldMember', { memberPath: { points: [a, b] } })
const flatOf = (shape: Shape) => Object.values(shape.sheetPatterns!)[0]
describe('边界曲面、修剪、缝合与加厚', () => {
  it('平面修剪后缝合、双侧加厚，并仅把实体输出给 STL 网格', () => {
    const a = panel(1, 0, 40),
      b = panel(3, 30, 60)
    b.boundary!.corners.reverse()
    const trim = f(2, 'surfaceTrim', { surfaces: [1], p: { axis: 0, offset: 30, keepSide: 2 } })
    const sew = f(4, 'surfaceSew', { surfaces: [2, 3] })
    const design = part(a, trim, b, sew)
    const open = build(decode(encode(design)).part)
    expect(open.solids).toBe(0)
    expect(open.pos).toHaveLength(0)
    expect(open.surfaces?.map((s) => s.id)).toEqual([4])
    expect(open.surfaceReports![2].area).toBeCloseTo(30 * 25, 6)
    expect(open.surfaceReports![4].area).toBeCloseTo(60 * 25, 6)
    expect(open.surfaceReports![4].perimeter).toBeCloseTo(170, 5)
    const stock = build({
      ...design,
      features: [...design.features, f(5, 'surfaceThicken', { surfaces: [4], p: { thickness: 2, side: 3 } })],
    })
    expect(stock.solids).toBe(1)
    expect(stock.surfaces).toEqual([])
    expect(stock.volume).toBeCloseTo(3000, 4)
    expect(stock.bounds![5][0][1]).toBeCloseTo(-1, 4)
  })
  it('缝合带有不同边界分段的曲面，并诊断超出公差的间隙', () => {
    const a = panel(1, 0, 30),
      b = panel(2, 30.003, 50, 0, 12.5)
    const sew = f(3, 'surfaceSew', { surfaces: [1, 2] })
    const trimmed = build(part(a, b, sew))
    expect(trimmed.surfaceReports![3].area).toBeCloseTo(1000, 0)
    expect(() => build(part(a, panel(2, 30.5, 50, 0, 12.5), sew))).toThrow('未形成连续缝合边')
    expect(build(part(a, b, sew, f(4, 'surfaceThicken', { surfaces: [3] }))).solids).toBe(1)
  })
  it('修剪随倾斜基准面的位置关联更新', () => {
    const base = panel(1, -20, 20)
    const plane = f(2, 'plane', { p: { plane: 1, offset: 0, tilt: 45, azimuth: 0 } })
    const trim = f(3, 'surfaceTrim', {
      surfaces: [1],
      surfacePlane: 2,
      p: { axis: 0, offset: 0, keepSide: 1 },
    })
    expect(build(part(base, plane, trim)).surfaceReports![3].area).toBeCloseTo(500, 6)
    const moved = { ...plane, p: { ...plane.p, offset: Math.SQRT1_2 * 4 } }
    expect(build(part(base, moved, trim)).surfaceReports![3].area).toBeCloseTo(400, 5)
  })
  it('曲线边产生曲面，封闭缝合体加厚后保留内腔', () => {
    const a = panel(1, 0, 30)
    a.boundary!.mids = [
      [15, 0, 6],
      [30, 12.5, 0],
      [15, 25, 0],
      [0, 12.5, 0],
    ]
    const curved = build(part(a, f(2, 'surfaceThicken', { surfaces: [1], p: { thickness: 1, side: 3 } })))
    expect(curved.surfaceReports![1].area).toBeGreaterThan(750)
    expect(curved.volume).toBeCloseTo(curved.surfaceReports![1].area, 0)
    const a0 = panel(1, 0, 12, 0, 12),
      a1 = panel(2, 0, 12, 0, 12, 12)
    const side = (id: number, corners: XYZ[]) => f(id, 'surfacePatch', { boundary: { corners } })
    const cube = part(
      a0,
      a1,
      side(3, [
        [0, 0, 0],
        [12, 0, 0],
        [12, 0, 12],
        [0, 0, 12],
      ]),
      side(4, [
        [12, 0, 0],
        [12, 12, 0],
        [12, 12, 12],
        [12, 0, 12],
      ]),
      side(5, [
        [12, 12, 0],
        [0, 12, 0],
        [0, 12, 12],
        [12, 12, 12],
      ]),
      side(6, [
        [0, 12, 0],
        [0, 0, 0],
        [0, 0, 12],
        [0, 12, 12],
      ]),
      f(7, 'surfaceSew', { surfaces: [1, 2, 3, 4, 5, 6] }),
      f(8, 'surfaceThicken', { surfaces: [7], p: { side: 1, thickness: 1 } }),
    )
    const hollow = build(cube)
    expect(hollow.surfaceReports![7].freeEdges).toBe(0)
    expect(hollow.solids).toBe(1)
    expect(hollow.volume).toBeCloseTo(14 ** 3 - 12 ** 3, 3)
  })
})
describe('钣金', () => {
  it('沿折弯链展开、修改板厚重新计算余量、DXF 保留毫米和折弯方向', () => {
    const a = fold(2, 1, 90, 20),
      b = fold(3, 2, -90, 15)
    const built = build(part(sheet, a, b))
    expect(built.bodies?.map((body) => body.id)).toEqual([1])
    expect(built.volume).toBeCloseTo(60 * 2 * (85 + 4 * Math.PI), 0)
    const flat = flatOf(built)
    expect(flat.length).toBeCloseTo(85 + Math.PI * 3.8, 8)
    expect(flat.bends.map((bend) => bend.angle)).toEqual([90, -90])
    const revised = flatOf(build(part({ ...sheet, p: { ...sheet.p, thickness: 3 } }, a, b)))
    expect(revised.length - flat.length).toBeCloseTo(Math.PI * 0.4, 8)
    const dxf = exportFlatDxf(revised)
    const imported = importDxf(dxf)
    const { loops } = contours(imported.sketch)
    expect(imported.assumedMillimeters).toBe(false)
    expect(loops).toHaveLength(1)
    expect(Math.max(...loops[0].path.map(([x]) => x))).toBeCloseTo(revised.length, 8)
    expect(imported.sketch.curves.filter((c) => c.construction)).toHaveLength(2)
    expect(dxf).toMatch(/BEND_UP[\s\S]+BEND_DOWN/)
    expect(importDxf(exportFlatDxf(revised, false)).sketch.curves.filter((c) => c.construction)).toHaveLength(
      0,
    )
  })
  it('阻止分叉折弯及自交', () => {
    expect(() => build(part(sheet, fold(2, 1, 90, 20), fold(3, 1, -90, 20)))).toThrow('须连续')
    const short = { ...sheet, p: { ...sheet.p, d: 30, thickness: 5 } }
    expect(() =>
      build(
        part(
          short,
          f(2, 'sheetBend', { sheetParent: 1, p: { length: 3, bendRadius: 0.2, bendAngle: 170 } }),
          f(3, 'sheetBend', { sheetParent: 2, p: { length: 40, bendRadius: 0.2, bendAngle: 170 } }),
        ),
      ),
    ).toThrow(/自交/)
  })
})
describe('焊件裁切与切割清单', () => {
  it('两根矩形管斜接，保持空心截面且没有体积交叠', () => {
    const a = member(1, [0, 0, 0], [100, 0, 0]),
      b = member(2, [100, 0, 0], [100, 70, 0])
    const cut = f(3, 'weldTrim', { endTrim: { member: 1, other: 2 } })
    const design = part(a, b, cut)
    const result = build(decode(encode(design)).part)
    expect(result.solids).toBe(2)
    expect(result.cutItems?.map((row) => row.length)).toEqual([110, 80])
    expect(result.cutItems![0].endAngle).toBeCloseTo(45, 6)
    expect(result.cutItems![1].startAngle).toBeCloseTo(45, 6)
    expect(result.volume).toBeCloseTo(144 * 170, 3)
    const inputs = result.bodies!.map((body) => {
      const positions = result.pos.slice(body.vertexStart * 3, (body.vertexStart + body.vertexCount) * 3)
      for (let i = 0; i < positions.length; i += 3) {
        const tmp = positions[i + 1]
        positions[i + 1] = -positions[i + 2]
        positions[i + 2] = tmp
      }
      const index = result.index
        .slice(body.triangleStart * 3, (body.triangleStart + body.triangleCount) * 3)
        .map((i) => i - body.vertexStart)
      const local = { ...body, vertexStart: 0, triangleStart: 0 }
      return { id: body.id, positions, shape: { ...result, index, bodies: [local] } }
    })
    expect(interferenceVolumes(inputs)).toEqual([])
    const changed = build(
      part(
        {
          ...a,
          memberPath: {
            points: [
              [-10, 0, 0],
              [100, 0, 0],
            ],
          },
        },
        b,
        cut,
      ),
    )
    expect(changed.cutItems![0].length).toBeCloseTo(120, 8)
    expect(weldCutCsv(changed.cutItems!)).toContain(',120,110,')
  })
  it('相同型材与端部条件合并数量，单端修短重新分组', () => {
    const a = member(1, [0, 0, 0], [70, 0, 0]),
      b = member(2, [0, 50, 0], [70, 50, 0])
    expect(weldCutList(build(part(a, b)).cutItems!)[0].quantity).toBe(2)
    const trim = f(3, 'weldTrim', { endTrim: { member: 2, end: 'end' }, p: { length: 6 } })
    const rows = weldCutList(build(part(a, b, trim)).cutItems!)
    expect(rows.map((i) => [i.length, i.quantity])).toEqual([
      [70, 1],
      [64, 1],
    ])
  })
  it('骨架草图变更后重新求下料长，并检测失联', () => {
    const sketch = f(1, 'sketch', {
      sketch: {
        next: 4,
        points: { 1: [0, 0], 2: [70, 0] },
        curves: [{ id: 3, type: 'line', a: 1, b: 2 }],
        rules: [],
      },
    })
    const a = member(2, [0, 0, 0], [1, 0, 0])
    a.memberPath!.line = { sketch: 1, curve: 3 }
    expect(build(part(sketch, a)).cutItems![0].length).toBeCloseTo(70)
    sketch.sketch!.points[2] = [90, 0]
    expect(build(part(sketch, a)).cutItems![0].length).toBeCloseTo(90)
    a.memberPath!.line.curve = 99
    expect(() => build(part(sketch, a))).toThrow('失联')
  })
})
