import { beforeAll, expect, it } from 'vitest'
import {
  build,
  ready,
  decode,
  encode,
  dependencies,
  removeBranch,
  defaults,
  newPart,
  type Part,
} from './model'
import { drawCurve, blankSketch, degrees, solve, type Pt, type Sketch } from './sketch'
import { unsupportedStep } from './step'
import { sweepPath, sweepArea } from './sweep'
import seal from '../examples/seal-plate.json'
import channels from '../examples/channel-block.json'

beforeAll(async () => {
  await ready
})
const example = (data: unknown = seal) => decode(JSON.stringify(data)).part
const line = (a: Pt, b: Pt) => drawCurve(blankSketch(), 'line', [a, b])
const simple = (sketch: Sketch = line([-30, 0], [30, 0])): Part => ({
  ...newPart(),
  features: [
    { id: 1, kind: 'box', name: '底板', p: { ...defaults.box, w: 100, d: 90, h: 24 } },
    { id: 2, kind: 'sketch', name: '路径', sketch, p: { ...defaults.sketch }, face: { owner: 1, sign: 1 } },
    { id: 3, kind: 'sweepCut', name: '切槽', p: { ...defaults.sweepCut }, baseId: 1, sketchId: 2 },
  ],
})
const close = (actual: number, expected: number) =>
  expect(Math.abs(actual / expected - 1)).toBeLessThan(0.002)
const volume = 100 * 90 * 24
const bendLoss = 2 - Math.PI / 2
it('cuts a rounded rectangular seal and a half-round serpentine with independent path dependencies', () => {
  const part = example()
  const m = build(part)
  expect(unsupportedStep(part)).toBeUndefined()
  expect(m.solids).toBe(1)
  const [route, channel, ring, groove] = part.features.slice(6)
  expect(degrees(route.sketch!)).toBe(0)
  expect(degrees(ring.sketch!)).toBe(0)
  const length = 304 - 4 * 12 * bendLoss
  const perimeter = 404 - 4 * 14 * bendLoss
  close(m.sweepCuts![channel.id].removed, (length * Math.PI * 25) / 2)
  close(m.sweepCuts![groove.id].removed, perimeter * 5 * 3)
  expect(m.ids).toContain(channel.id)
  expect(m.ids).toContain(groove.id)
  const cut = build(part, true, channel.id)
  expect(cut.volume).toBe(m.volume)
  expect(cut.ids).toContain(-100)
  expect(cut.pos).not.toEqual(m.pos)
  route.sketch!.rules.find((r) => r.value === 84)!.value = 82
  route.sketch = solve(route.sketch!)
  part.features[0].p.h = 28
  const edited = build(decode(encode(part)).part)
  expect(edited.sketchOffsets?.[route.id]).toBe(28)
  close(edited.sweepCuts![channel.id].removed, ((length - 2) * Math.PI * 25) / 2)
  close(edited.sweepCuts![groove.id].removed, perimeter * 5 * 3)
})
it('keeps the sign and independent removal of each buried U-channel copy', () => {
  const part = example(channels)
  const m = build(part)
  expect(m.solids).toBe(1)
  const one = (2 * 71 + 28 - 2 * 12 * bendLoss) * 36 * Math.PI
  close(m.sweepCuts![4].removed, one)
  close(m.sweepCuts![5].removed, 2 * one)
  const base = (148 * 90 - (4 - Math.PI) * 81) * 24
  close(base - m.volume, 3 * one)
  part.features[2].off = true
  const graph = dependencies(part.features)
  expect([...graph.disabled]).toEqual(expect.arrayContaining([3, 4, 5]))
  close(build(part).volume, base)
  expect(removeBranch(part, 3).features.map((f) => f.id)).toEqual([1, 2])
})
it('clips parallel to the path within the stock without changing mass or the original model', () => {
  for (const part of [simple(), example(channels)]) {
    const id = part.features.find((f) => f.kind === 'sweepCut')!.id
    const clipped = build(part, true, { parallelTo: id })
    const raw = build(part)
    expect(clipped.volume).toBe(raw.volume)
    expect(clipped.sweepCuts).toEqual(raw.sweepCuts)
    expect(clipped.ids).toContain(-100)
    const height = clipped.pos.reduce((max, v, i) => (i % 3 === 1 ? Math.max(max, v) : max), -Infinity)
    expect(height).toBeCloseTo(id === 3 ? 22 : 12, 5)
    expect(clipped.ids).toContain(id)
  }
})
it('uses the supporting side for zero-inset, recessed, and buried channels on either face', () => {
  const part = simple()
  for (const sign of [1, -1]) {
    part.features[1].face!.sign = sign
    for (const inset of [0, 2, 9]) {
      part.features[2].p.inset = inset
      const area =
        inset > 4
          ? 16 * Math.PI
          : 16 * (Math.PI / 2 + Math.asin(inset / 4)) + inset * Math.sqrt(16 - inset ** 2)
      const m = build(part)
      close(volume - m.volume, area * 60)
      expect(m.solids).toBe(1)
    }
  }
})
it('millimetre-accurate flat groove from either face or the reversed side of a datum', () => {
  const part = simple()
  const [_, path, cut] = part.features
  Object.assign(cut.p, { form: 2, depth: 6, diameter: 9 })
  for (const sign of [1, -1]) {
    path.face!.sign = sign
    expect(volume - build(part).volume).toBeCloseTo(60 * 9 * 6, 5)
    cut.reverse = true
    expect(() => build(part)).toThrow(/未切入/)
    cut.reverse = false
  }
  delete path.face
  path.p.offset = 24
  cut.reverse = true
  expect(volume - build(part).volume).toBeCloseTo(60 * 9 * 6, 5)
})
it('supports a circular track, full-depth separation and annular material removal', () => {
  const part = simple(
    drawCurve(blankSketch(), 'disk', [
      [0, 0],
      [22, 0],
    ]),
  )
  const cut = part.features[2]
  const length = 44 * Math.PI
  close(volume - build(part).volume, length * 8 * Math.PI)
  cut.p.form = 2
  cut.p.depth = 25
  const m = build(part)
  expect(m.solids).toBe(2)
  close(volume - m.volume, length * 8 * 24)
})
it('computes rectangular width and depth on a line joined to a reversed tangent arc', () => {
  const s = drawCurve(line([-32, 0], [0, 0]), 'arc', [
    [20, 20],
    [0, 0],
    [Math.sqrt(200), 20 - Math.sqrt(200)],
  ])
  const part = simple(s)
  const p = part.features[2].p
  p.form = 2
  expect(sweepArea(sweepPath(s, p))).toEqual(32)
  close(volume - build(part).volume, (32 + 10 * Math.PI) * 32)
})
it('rejects disconnected, branching and self-crossing paths, and inadequate bend radii', () => {
  const part = simple()
  const s = part.features[1]
  s.sketch = drawCurve(s.sketch!, 'line', [
    [20, 10],
    [20, 20],
  ])
  expect(() => build(part)).toThrow(/不连续/)
  s.sketch = drawCurve(
    drawCurve(line([0, 0], [12, 0]), 'line', [
      [0, 0],
      [0, 15],
    ]),
    'line',
    [
      [0, 0],
      [-12, 0],
    ],
  )
  expect(() => build(part)).toThrow(/分叉/)
  s.sketch = drawCurve(
    drawCurve(line([-40, -25], [40, 25]), 'line', [
      [40, 25],
      [-40, 25],
    ]),
    'line',
    [
      [-40, 25],
      [40, -25],
    ],
  )
  expect(() => build(part)).toThrow(/自交/)
  part.features[2].p.bend = 4
  expect(() => build(part)).toThrow(/弯曲半径/)
})
it('flags a zero-thickness roof including relative offsets but permits clearance', () => {
  const part = simple()
  const [, drawing, cut] = part.features
  for (const sign of [1, -1]) {
    drawing.face!.sign = sign
    drawing.p.offset = 2 * sign
    cut.p.inset = 6
    expect(() => build(part)).toThrow(/零厚度/)
    cut.p.inset = 7
    close(volume - build(part).volume, 60 * 16 * Math.PI)
  }
})
it('blocks missed, redundant and full-body cuts', () => {
  const part = simple()
  part.features[2].p.inset = 32
  expect(() => build(part)).toThrow(/未切入/)
  part.features[2].p.inset = 0
  part.features.push({ kind: 'mirror', name: '镜像', id: 4, sourceId: 3, p: { axis: 0, offset: 0 } })
  expect(() => build(part)).toThrow(/未切入/)
  part.features.pop()
  part.features[1].sketch = line([-60, 0], [60, 0])
  Object.assign(part.features[2].p, { form: 2, depth: 40, diameter: 100 })
  expect(() => build(part)).toThrow(/整个实体/)
})
it('checks base and sketch references and rejects malformed parameters on reload', () => {
  const part = simple(),
    cut = part.features[2]
  delete cut.baseId
  expect(() => build(part)).toThrow(/切除基体/)
  cut.baseId = 1
  cut.sketchId = 1
  expect(() => build(part)).toThrow(/路径草图/)
  cut.sketchId = 2
  for (const bad of [{ form: 3 }, { diameter: 0 }, { inset: -1 }, { depth: 0 }, { bend: 0 }]) {
    cut.p = Object.assign({ ...defaults.sweepCut }, bad)
    expect(() => decode(JSON.stringify(part))).toThrow()
  }
})
