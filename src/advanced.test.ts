import { beforeAll, describe, expect, it } from 'vitest'
import { build, ready } from './model'
import { newPart, defaults, decode, encode, type Feature, type Part } from './project'
import { topology } from './topology'
import { drawCurve, blankSketch } from './sketch'
import { framePoint, planeFrame } from './frame'
import example from '../examples/advanced-paths.json'

beforeAll(() => ready)
const f = (id: number, kind: string, patch: Partial<Feature> = {}): Feature => ({
  id,
  kind,
  name: kind + ' ' + id,
  p: { ...defaults[kind] },
  ...patch,
})
const part = (...features: Feature[]): Part => ({ ...newPart(), features })
const box = f(1, 'box', { p: { ...defaults.box, w: 80, d: 62, h: 32 } })
const top = { owner: 1, sign: 1 }
const drill = f(2, 'drill', { face: top, through: true, p: { ...defaults.drill, form: 1, diameter: 15 } })

describe('高级边处理', () => {
  it('倒角与圆角加工内孔圆边，记录可回读的精确轴和半径', () => {
    const plain = build(part(box, drill))
    for (const kind of ['edgeRound', 'edgeBevel']) {
      const edge = f(3, kind, { edges: [{ owner: 2, a: 2, b: 0, hole: { member: 0, rim: 'entry' } }] })
      const shape = build(part(box, drill, edge))
      expect(shape.solids).toBe(1)
      expect(shape.volume).toBeLessThan(plain.volume)
      expect(shape.finishEdges?.[3][0]).toMatchObject({ radius: 7.5 })
    }
  })
  it('三条边可共顶点，且支持沿直边变化的半径', () => {
    const stock = build(part(box))
    const chain = f(2, 'edgeRound', {
      edges: [
        { owner: 1, a: 1, b: 2 },
        { owner: 1, a: 1, b: 3 },
        { owner: 1, a: 2, b: 3 },
      ],
    })
    const corner = build(part(box, chain))
    expect(corner.volume).toBeLessThan(stock.volume)
    const variable = build(part(box, { ...chain, edges: chain.edges!.slice(0, 1), endRadius: 4 }))
    expect(variable.solids).toBe(1)
    expect(variable.finishEdges?.[2][0]).toHaveProperty('ends')
  })
  it('识别拔模件的斜直边', () => {
    const draft = f(2, 'draft', { face: top, sideDraft: { angles: [6, 2, 3, 4], neutral: 0.3 } })
    const mesh = build(part(box, draft))
    const edge = [...topology(mesh).selectable.values()].find((e) => e.ref?.segment)
    expect(edge?.ref).toBeDefined()
    const changed = build(part(box, draft, f(3, 'edgeBevel', { edges: [edge!.ref!], p: { c: 0.5 } })))
    expect(changed.volume).toBeLessThan(mesh.volume)
  })
})
describe('逐面拔模与抽壳', () => {
  it('四侧拔模跨分型面，组合侧壁厚度和相邻面开口', () => {
    const draft = f(2, 'draft', { face: top, sideDraft: { angles: [4, 0, -2, 6], neutral: 0.5 } })
    const shell = f(3, 'shell', { face: top, sideShell: { walls: [1, 2, 3, 4], openings: [0] } })
    const drafted = build(part(box, draft))
    const opened = build(part(box, draft, shell))
    expect(opened.solids).toBe(1)
    expect(opened.volume).toBeLessThan(drafted.volume / 2)
    expect(opened.shells?.[3].bottom).toBe(2)
    expect(opened.shells?.[3].removed).toBeCloseTo(drafted.volume - opened.volume!, 3)
    const slant = [...topology(drafted).selectable.values()].find((e) => e.ref?.segment)!
    const round = f(3, 'edgeRound', { edges: [slant.ref!], p: { r: 0.6 } })
    expect(build(part(box, draft, round)).solids, JSON.stringify(slant.ref)).toBe(1)
    const combined = build(part(box, draft, round, { ...shell, id: 4 }))
    expect(combined.solids).toBe(1)
    expect(combined.volume).toBeLessThan(opened.volume)
  })
})
describe('路径加强筋和柱根', () => {
  it('连接四角柱及偏心柱，改柱位仍保留贯穿孔', () => {
    const shell = f(2, 'shell', { face: top })
    for (const layout of [1, 4]) {
      const post = f(3, 'mountPost', {
        baseId: 2,
        through: true,
        rootRadius: 1.4,
        p: { ...defaults.mountPost, layout, x: 12, y: 12 },
      })
      const rib = f(4, 'pathRib', {
        baseId: 2,
        postId: 3,
        ribPath: {
          path: [
            [-10, -4],
            [-4, 3],
          ],
          member: 0,
          root: 0.6,
        },
      })
      const plain = build(part(box, shell, post))
      const result = build(part(box, shell, post, rib))
      expect(result.solids).toBe(1)
      expect(result.volume).toBeGreaterThan(plain.volume)
      const references = new Set(topology(result).projectable.keys())
      expect(references.has('3/2/' + (layout === 4 ? 1 : 5) + '/entry')).toBe(true)
      const moved = { ...post, p: { ...post.p, x: 15 } }
      expect(build(part(box, shell, moved, rib)).volume).not.toBeCloseTo(result.volume, 2)
    }
  })
})
describe('空间扫描与引导放样', () => {
  const rectangle = drawCurve(blankSketch(), 'centerRect', [
    [0, 0],
    [3, 2],
  ])
  const sketch = f(1, 'sketch', { sketch: rectangle })
  it('沿三维路径扫掠草图，支持截面渐变，并拒绝折返', () => {
    const sweep = f(2, 'spaceSweep', {
      spaceSweep: {
        sketch: 1,
        path: [
          [0, 0, 0],
          [0, 0, 35],
          [38, 0, 35],
          [38, 28, 35],
        ],
      },
      p: { diameter: 6, bend: 12, scale: 1.5 },
    })
    const shape = build(decode(encode(part(sketch, sweep))).part)
    expect(shape.solids).toBe(1)
    expect(shape.volume).toBeGreaterThan(2000)
    expect(() =>
      build(
        part(sketch, {
          ...sweep,
          spaceSweep: {
            path: [
              [0, 0, 0],
              [0, 0, 40],
              [0, 0, 10],
            ],
            sketch: 1,
          },
        }),
      ),
    ).toThrow('折返')
    const crossing = f(2, 'spaceSweep', {
      p: { diameter: 4, bend: 6, scale: 1 },
      spaceSweep: {
        path: [
          [-10, 0, 0],
          [25, 0, 0],
          [25, 30, 0],
          [0, 30, 0],
          [0, -10, 0],
        ],
      },
    })
    expect(() => build(part(crossing))).toThrow('自交')
  })
  it('非平行自由截面可沿引导线变化，端部零曲率改变过渡', () => {
    const next = f(2, 'plane', { p: { plane: 1, offset: 34, tilt: 19, azimuth: 0 } })
    const end = f(3, 'sketch', {
      planeId: 2,
      sketch: drawCurve(blankSketch(), 'disk', [
        [0, 0],
        [4, 0],
      ]),
    })
    const loft = f(4, 'guidedLoft', { guidedLoft: { sections: [1, 3], start: 1, end: 2 } })
    const plain = build(part(sketch, next, end, loft))
    expect(plain.solids).toBe(1)
    const variant = build(
      part(sketch, next, end, { ...loft, guidedLoft: { ...loft.guidedLoft!, start: 0, end: 0 } }),
    )
    expect(variant.volume).not.toBeCloseTo(plain.volume, 2)
    const start = f(5, 'sketch', { sketch: rectangle, p: { plane: 1, offset: 34 } })
    const guided = f(6, 'guidedLoft', {
      guidedLoft: {
        sections: [1, 5],
        start: 0,
        end: 0,
        guide: [
          [3, 0, 0],
          [12, 0, 17],
          [3, 0, 34],
        ],
      },
    })
    expect(build(part(sketch, start, guided)).solids).toBe(1)
    expect(() =>
      build(
        part(sketch, start, {
          ...guided,
          guidedLoft: {
            ...guided.guidedLoft!,
            guide: [
              [9, 0, 0],
              [12, 0, 17],
              [3, 0, 34],
            ],
          },
        }),
      ),
    ).toThrow('未通过')
    const outlet = framePoint(planeFrame(1, 19), [4, 0], 34)
    const rail: Feature = {
      ...loft,
      guidedLoft: { sections: [1, 3], start: 0, end: 0, guide: [[3, 0, 0], [13, 0, 15], outlet] },
    }
    expect(build(part(sketch, next, end, rail)).solids).toBe(1)
  })
  it('内置空间扫描与非平行放样样件包含两个独立实体', () => {
    expect(build(decode(JSON.stringify(example)).part).solids).toBe(2)
  })
})
