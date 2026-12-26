import { beforeAll, describe, expect, it } from 'vitest'
import { build, ready } from './model'
import { decode, defaults, encode, newPart, type Feature } from './project'
import { exportFlatDxf, importDxf } from './dxf'

beforeAll(() => ready)
const feature = (id: number, kind: string, properties: Partial<Feature> = {}): Feature => ({
  ...properties,
  id,
  kind,
  name: kind + ' ' + id,
  p: { ...defaults[kind], ...properties.p },
})
const part = (...features: Feature[]) => ({ ...newPart(), features })
const face = { owner: 1, sign: 1 }
const ring = (id: number, z: number, outer: number, inner?: number) =>
  feature(id, 'sketch', {
    p: { plane: 1, offset: z },
    sketch: {
      next: 4,
      points: { 1: [0, 0] },
      rules: [],
      curves: [
        { id: 2, type: 'circle', a: 1, r: outer },
        ...(inner ? [{ id: 3, type: 'circle' as const, a: 1, r: inner }] : []),
      ],
    },
  })

describe('发布候选制造样件', () => {
  it('分型面两侧逐面拔模并抽壳，样条筋从壳底连接安装柱', () => {
    const stock = feature(1, 'box', { p: { w: 80, d: 62, h: 32 } })
    const draft = feature(2, 'draft', {
      face,
      sideDraft: { angles: [5, 0, 3, 5], neutral: 0.42, split: true },
    })
    const shell = feature(3, 'shell', { face, sideShell: { walls: [2, 2.4, 2, 2], openings: [] } })
    const post = feature(4, 'mountPost', {
      baseId: 3,
      rootRadius: 1,
      through: true,
      p: { x: 13, y: 4, h: 14 },
    })
    const rib = feature(5, 'pathRib', {
      baseId: 3,
      postId: 4,
      ribPath: {
        curve: 'spline',
        path: [
          [-27, -7],
          [-20, -11],
          [-11, -8],
          [0, -1],
        ],
        root: 1,
      },
    })
    const base = build(part(stock, draft, shell, post))
    const advanced = build(decode(encode(part(stock, draft, shell, post, rib))).part)
    expect(advanced.solids).toBe(1)
    expect(advanced.volume).toBeGreaterThan(base.volume)
    expect(advanced.shells?.[3].removed).toBeGreaterThan(90000)
  })

  it('完整外圆和内孔圆边可沿圆周变化半径并保持封闭实体', () => {
    const cylinder = feature(1, 'circle', { p: { r: 18, h: 20 } })
    const round = feature(2, 'edgeRound', {
      edges: [{ owner: 1, a: 2, b: 0 }],
      circlePeakRadius: 2.2,
      p: { r: 1 },
    })
    const cut = build(part(cylinder, round))
    expect(cut.solids).toBe(1)
    expect(cut.volume).toBeLessThan(build(part(cylinder)).volume)
    const box = feature(1, 'box', { p: { w: 50, d: 46, h: 20 } })
    const drill = feature(2, 'drill', { face, through: true, p: { diameter: 12 } })
    const rim = feature(3, 'edgeRound', {
      edges: [{ owner: 2, a: 2, b: 0, hole: { member: 0, rim: 'entry' } }],
      circlePeakRadius: 2,
      p: { r: 1 },
    })
    expect(build(part(box, drill, rim)).volume).toBeLessThan(build(part(box, drill)).volume)
  })

  it('样条空心扫描和双引导线内环放样保留贯通内壁', () => {
    const path: [number, number, number][] = [
      [0, 0, 0],
      [0, 4, 22],
      [7, 17, 45],
    ]
    const curve = feature(1, 'spaceSweep', {
      p: { diameter: 12, scale: 1.15 },
      spaceSweep: { path, curve: 'spline', wall: 1.25 },
    })
    const solid = build(part({ ...curve, spaceSweep: { path, curve: 'spline' } }))
    const tube = build(part(curve))
    expect(tube.solids).toBe(1)
    expect(tube.volume).toBeLessThan(solid.volume * 0.5)
    expect(tube.volume).toBeGreaterThan(2000)
    const guidedLoft = {
      sections: [1, 2],
      guide: [
        [8, 0, 0],
        [8, 0, 4],
        [9, 0, 15],
        [10, 0, 23],
        [10, 0, 28],
      ],
      secondGuide: [
        [-8, 0, 0],
        [-8, 0, 4],
        [-9.5, 0, 15],
        [-10, 0, 23],
        [-10, 0, 28],
      ],
      start: 1,
      end: 2,
    } as NonNullable<Feature['guidedLoft']>
    const loft = feature(3, 'guidedLoft', { guidedLoft })
    const hollow = build(part(ring(1, 0, 8, 4), ring(2, 28, 10, 5), loft))
    expect(hollow.solids).toBe(1)
    expect(hollow.volume).toBeLessThan(build(part(ring(1, 0, 8), ring(2, 28, 10), loft)).volume * 0.8)
    expect(() => build(part(ring(1, 0, 8, 4), ring(2, 28, 10), loft))).toThrow('内环数量')
  })

  it('折弯前后的法兰孔保持直径并随中性层余量移动，DXF 回读为独立圆', () => {
    const base = feature(1, 'sheetBase', { p: { w: 60, d: 45, thickness: 2, kFactor: 0.42 } })
    const hole = feature(2, 'sheetHole', { sheetParent: 1, sheetFlange: 1, p: { x: 12, y: -8, diameter: 5 } })
    const bend = feature(3, 'sheetBend', { sheetParent: 2, p: { length: 24, bendRadius: 4, bendAngle: 90 } })
    const far = feature(4, 'sheetHole', { sheetParent: 3, sheetFlange: 3, p: { x: 12, y: 8, diameter: 6 } })
    const expected = (thickness: number, angle: number) =>
      45 + ((angle * Math.PI) / 180) * (4 + 0.42 * thickness) + 12
    for (const [thickness, bendAngle] of [
      [2, 90],
      [3, 60],
    ]) {
      const doc = part(
        { ...base, p: { ...base.p, thickness } },
        hole,
        { ...bend, p: { ...bend.p, bendAngle } },
        far,
      )
      const shape = build(decode(encode(doc)).part)
      const pattern = shape.sheetPatterns![4]
      expect(pattern.holes[0]).toMatchObject({ x: 12, y: 22, radius: 2.5 })
      expect(pattern.holes[1].x).toBeCloseTo(expected(thickness, bendAngle), 8)
      const { sketch: dxf } = importDxf(exportFlatDxf(pattern, false))
      const circles = dxf.curves.filter((curve) => curve.type === 'circle')
      expect(circles.map(({ r }) => r)).toEqual([2.5, 3])
      expect(dxf.points[circles[1].a][0]).toBeCloseTo(expected(thickness, bendAngle), 6)
    }
    expect(() => build(part(base, hole, bend, { ...far, p: { ...far.p, x: 2 } }))).toThrow('折弯区与板边')
    expect(() =>
      build(part(base, hole, { ...far, sheetParent: 2, sheetFlange: 1, p: { x: 13, y: -8, diameter: 6 } })),
    ).toThrow('孔重叠')
  })
})
