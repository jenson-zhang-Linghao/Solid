import { beforeAll, describe, it, expect } from 'vitest'
import fixture from '../examples/dxf-hole-plate.dxf?raw'
import { importDxf, exportDxf } from './dxf'
import { arcData, contours, drawCurve } from './sketch'
import { axisSeparation } from './step'
import { validateDrawing, type DrawingDimension, type DrawingGeometry, type DrawingSheet } from './drawing'
import { dimensionsFor, resolveDimension } from './drawingDimensions'
import { drawingPdf } from './drawingPdf'
import { makeSheet } from './drawingScene'
import { encode, decode, newPart } from './project'
import { assemblyExample } from './assemblyExample'
import { qRotation } from './assemblyMath'
import { build, ready } from './model'

const sheet: DrawingSheet = {
  paper: 'A4',
  scale: '1:2',
  sectionY: 0,
  hidden: true,
  title: '',
  number: 'P-01',
  revision: 'A',
  author: '',
  annotations: [
    { kind: 'diameter', view: 'top', edge: '4/2/0/entry', plus: 0.02, minus: 0.02, offset: [18, -16] },
  ],
}
describe('DXF 草图交换', () => {
  it('保留闭合外框和内孔，并统一成毫米', () => {
    const { sketch } = importDxf(fixture.replace('$INSUNITS\n70\n4', '$INSUNITS\n70\n1'))
    expect(sketch.curves.at(-1)?.r).toBeCloseTo(203.2)
    const exported = importDxf(exportDxf(sketch))
    expect(exported.sketch.curves).toHaveLength(5)
    expect(contours(exported.sketch).loops).toHaveLength(2)
    expect(Object.values(exported.sketch.points)).toContainEqual([762, -508])
    expect(exported.assumedMillimeters).toBe(false)
  })
  it('保持带 bulge 的圆弧、完整椭圆、三次样条和构造线', () => {
    const { sketch } = importDxf(fixture.replace('-30\n20\n-20', '-30\n20\n-20\n42\n1'))
    const a = sketch.curves[0]
    expect(arcData(sketch.points[a.a], sketch.points[a.b!], sketch.points[a.via!]).sweep).toBeCloseTo(Math.PI)
    const ellipse = drawCurve(sketch, 'ellipse', [
      [10, 0],
      [15, 0],
      [10, 3],
    ])
    const spline = drawCurve(
      ellipse,
      'spline',
      [
        [1, 1],
        [9, 1],
        [2, 3],
        [6, 3],
      ],
      true,
    )
    expect(importDxf(exportDxf(spline)).sketch.curves.map((c) => c.type)).toEqual([
      'arc',
      'line',
      'line',
      'line',
      'circle',
      'ellipse',
      'spline',
    ])
    expect(importDxf(exportDxf(spline)).sketch.curves.at(-1)?.construction).toBe(true)
  })
  it('报告不支持的实体并拒绝无二维图元的文件', () => {
    expect(importDxf(fixture.replace('CIRCLE', 'INSERT')).skipped).toEqual(['INSERT'])
    expect(() => importDxf('0\nEOF')).toThrow('ENTITIES')
  })
})

describe('工程测量与工程图', () => {
  beforeAll(() => ready)
  it('计算平行和异面圆柱轴之间的距离', () => {
    expect(axisSeparation([0, 0, 0], [0, 0, 1], [3, 4, 6], [0, 0, -1])).toBe(5)
    expect(axisSeparation([0, 0, 0], [1, 0, 0], [0, 3, 4], [0, 1, 0])).toBe(4)
  })
  it('保存图纸设置和失联引用，并约束存档格式', () => {
    expect(decode(encode({ ...newPart(), drawing: sheet })).part.drawing).toEqual(sheet)
    expect(() => validateDrawing({ ...sheet, sectionY: Infinity })).toThrow()
  })
  it('跨实例投影角度与端点距离，关联半径仅使用轴向视图', () => {
    const [{ part }, { part: sleeve }] = assemblyExample().revisions
    const shape = build(part)
    const targets = dimensionsFor([
      { instance: 1, part, shape },
      { instance: 2, part, shape, pose: { position: [7, 13, 0], rotation: qRotation([0, 0, Math.PI / 3]) } },
      { instance: 3, part: sleeve, shape: build(sleeve) },
    ])
    const a = { instance: 1, edge: '1/2/3' },
      b = { instance: 2, edge: '1/2/3' }
    const angle: DrawingDimension = {
      kind: 'angle',
      view: 'top',
      a,
      b,
      offset: [12, -10],
      supplementary: false,
    }
    expect(resolveDimension(angle, targets).geometry?.value).toBeCloseTo(60)
    expect(resolveDimension({ ...angle, supplementary: true }, targets).geometry?.value).toBeCloseTo(120)
    const linear: DrawingDimension = {
      kind: 'linear',
      view: 'front',
      a,
      b: a,
      ends: [0, 1],
      offset: [12, -10],
    }
    expect(resolveDimension(linear, targets).geometry?.value).toBeCloseTo(76)
    expect(
      resolveDimension({ ...linear, b, ends: [0, 0], view: 'top' }, targets).geometry?.value,
    ).toBeGreaterThan(0)
    const radius: DrawingDimension = {
      kind: 'radius',
      view: 'top',
      offset: [12, -10],
      a: { instance: 3, edge: '2/2/0/entry' },
    }
    expect(resolveDimension(radius, targets).geometry?.value).toBeCloseTo(8.1)
    expect(resolveDimension({ ...radius, view: 'front' }, targets).issue).toContain('引用 A 已失联')
    expect(resolveDimension({ ...angle, b: { ...b, instance: 99 } }, targets).issue).toContain(
      '引用 B 已失联',
    )
    validateDrawing({ ...sheet, annotations: [...sheet.annotations, angle, linear, radius] })
    expect(() => validateDrawing({ ...sheet, annotations: [{ ...linear, ends: [0, 2] as never }] })).toThrow()
    expect(() =>
      validateDrawing({ ...sheet, annotations: [{ ...radius, a: { ...radius.a, instance: 0 } }] }),
    ).toThrow()
  })
  it('使用图纸毫米坐标绘制矢量线，保持实际纸张比例', async () => {
    const paths: [number, number][][] = [
      [
        [0, 0],
        [30, 0],
        [30, 10],
        [0, 10],
        [0, 0],
      ],
    ]
    const view = { visible: paths, hidden: [] }
    const data: DrawingGeometry = {
      min: [0, 0, 0],
      max: [30, 10, 10],
      sectionY: 0,
      views: { top: view, front: view, right: view, section: view },
    }
    expect(makeSheet(sheet, data, [], 'Test').issues).toHaveLength(1)
    const scene = makeSheet(
      sheet,
      data,
      [{ edge: '4/2/0/entry', view: 'top', center: [10, 5], label: 'hole', radius: 4 }],
      'Test',
    )
    expect(scene.issues).toHaveLength(0)
    expect(scene.labels.some((l) => l.value === 'Ø8 ±0.02')).toBe(true)
    expect(scene.strokes.some(({ points }) => Math.abs(points[1][0] - points[0][0]) === 15)).toBe(true)
    const pdf = await drawingPdf({ ...scene, labels: [] }).text()
    expect(pdf).toContain('/MediaBox [0 0 841.88976 595.27559]')
    expect(pdf).toContain('/PrintScaling /None')
    expect(pdf.indexOf('xref')).toBe(Number(pdf.match(/startxref\n(\d+)/)?.[1]))
  })
})
