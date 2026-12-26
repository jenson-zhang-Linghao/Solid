import { beforeAll, it, expect } from 'vitest'
import fixture from '../examples/flange-cuts.json?raw'
import { build, ready } from './model'
import { decode, encode } from './project'
import { exportFlatDxf, importDxf } from './dxf'
import { sheetPlan } from './sheetMetal'

beforeAll(() => ready)
it('折叠切除与展开处于同一法兰坐标，圆孔、旋转槽和凹多边形可共同重建', () => {
  const doc = decode(fixture).part
  const stock = {
    ...doc,
    features: doc.features
      .filter((f) => f.id !== 4 && f.id !== 6)
      .map((f) => (f.id === 5 ? { ...f, sheetParent: 3 } : f)),
  }
  const shape = build(decode(encode(doc)).part)
  const amount = build(stock).volume - shape.volume
  const points = doc.features[5].sheetContour!
  const polygon =
    points.reduce((sum, [x, y], i) => {
      const [u, v] = points[(i + 1) % points.length]
      return sum + x * v - y * u
    }, 0) / 2
  expect(shape.solids).toBe(1)
  expect(amount).toBeCloseTo(2 * (40 + Math.PI * 2.5 ** 2 + polygon), 1)
  const plan = sheetPlan(doc.features[5], doc.features)
  const [slot, cut] = plan.flat.cuts
  expect(slot.vertices.filter((v) => v.bulge)).toHaveLength(2)
  const x = 45 + (Math.PI / 2) * (4 + 0.42 * 2) + 12
  expect(slot.vertices.reduce((sum, v) => sum + v.point[0] / 4, 0)).toBeCloseTo(x, 8)
  expect(cut.vertices[0].point[1]).toBe(16)
  expect(importDxf(exportFlatDxf(plan.flat)).sketch.curves.filter((c) => c.type === 'arc')).toHaveLength(2)
})
it('折弯区、贴边、相交和自交轮廓报告具体特征', () => {
  const doc = decode(fixture).part
  const [base, hole, first, slot, second, cut] = doc.features
  expect(() => build({ ...doc, features: [base, hole, first, { ...slot, p: { ...slot.p, x: 2 } }] })).toThrow(
    /第一法兰长圆孔.*折弯区/,
  )
  expect(() =>
    build({
      ...doc,
      features: [base, hole, first, slot, second, { ...cut, sheetFlange: 3, p: { x: 12, y: 11 } }],
    }),
  ).toThrow(/末端闭合切口.*相交.*第一法兰长圆孔/)
  expect(() =>
    build({
      ...doc,
      features: [
        base,
        hole,
        first,
        slot,
        second,
        {
          ...cut,
          sheetContour: [
            [-4, -3],
            [4, 3],
            [-4, 3],
            [4, -3],
          ],
        },
      ],
    }),
  ).toThrow(/末端闭合切口.*自交/)
})
