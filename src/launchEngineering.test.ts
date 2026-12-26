import { beforeAll, expect, it } from 'vitest'
import { build, ready } from './model'
import { decode, encode } from './project'
import { spatialMesh } from './spatialFeatures'
import finishing from '../examples/launch-finishing.json?raw'
import spatial from '../examples/launch-spatial.json?raw'
import ribs from '../examples/launch-ribs.json?raw'

beforeAll(() => ready)
it('解析圆弧跨半径重建，三边交汇保持两实体且影响各自目标', () => {
  const part = decode(finishing).part
  const [[a, b], stock] = [
    build(part).bodies!,
    build({ ...part, features: part.features.filter((f) => f.kind !== 'edgeRound') }),
  ]
  expect(a.volume).toBeLessThan(stock.bodies![0].volume)
  expect(b.volume).toBeLessThan(stock.bodies![1].volume)
  part.features[0].p.r = 21
  part.features.at(-1)!.p.r = 2.4
  expect(build(decode(encode(part)).part).solids).toBe(2)
})
it('空间样条只切目标，双引导放样与扫描截面均可保留多个内环', () => {
  const part = decode(spatial).part
  const [stock, cut, first, , loft] = part.features
  const shape = build(part)
  expect(shape.solids).toBe(2)
  expect(shape.sweepCuts![cut.id].removed).toBeGreaterThan(1300)
  expect(shape.sweepCuts![cut.id].removed).toBeLessThan(1500)
  expect(shape.bodies![0].volume).toBeCloseTo(50 * 40 * 18 - shape.sweepCuts![cut.id].removed)
  const profileSweep = {
    ...cut,
    id: 8,
    name: '双内环扫描',
    targetBody: undefined,
    spaceSweep: {
      path: [
        [0, 0, 0],
        [0, 0, 25],
      ] as [number, number, number][],
      sketch: first.id,
    },
  }
  expect(spatialMesh(profileSweep, [first]).hollow).toBe(true)
  expect(build({ ...part, features: [first, profileSweep] }).solids).toBe(1)
  const four = structuredClone(first)
  four.sketch = {
    next: 11,
    points: { 1: [75, 0], 2: [70, -5], 3: [70, 5], 4: [80, -5], 5: [80, 5] },
    rules: [],
    curves: [13, 2, 2, 2, 2].map((r, i) => ({ id: i + 6, type: 'circle', a: i + 1, r })),
  }
  const multiple = build({ ...part, features: [four, profileSweep] })
  expect(multiple.solids).toBe(1)
  const sectionArea = 16 * Math.sin(Math.PI / 16) * (13 ** 2 - 4 * 2 ** 2)
  expect(multiple.volume).toBeCloseTo(sectionArea * 25, 2)
  const missing = {
    ...part,
    features: [
      stock,
      {
        ...cut,
        spaceSweep: {
          ...cut.spaceSweep!,
          path: cut.spaceSweep!.path.map(([x, y, z]) => [x, y + 50, z] as [number, number, number]),
        },
      },
    ],
  }
  expect(() => build(missing)).toThrow('未切入实体')
  const invalid = structuredClone(part)
  invalid.features[2].sketch!.points[3] = [72, 0]
  expect(() => build(invalid)).toThrow(/双内环截面.*轮廓相交或重叠/)
  expect(() => build({ ...part, features: [loft] })).toThrow()
})
it('不对称拔模壳体两条圆根筋在交汇后仍是一个封闭实体', () => {
  const part = decode(ribs).part
  const before = build({ ...part, features: part.features.slice(0, -1) })
  const after = build(part)
  expect(after.solids).toBe(1)
  expect(after.volume).toBeGreaterThan(before.volume + 200)
})
